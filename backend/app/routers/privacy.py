"""Self-serve GDPR-style data export and cascade account deletion."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import clear_auth_cookies, get_current_user, require_csrf
from app.db import get_db
from app.db_models import (
    ActivityLog,
    AuditLog,
    Invite,
    Membership,
    Project,
    Task,
    TaskComment,
    TimeEntry,
    User,
    Workspace,
)
from app.limiter import limiter

router = APIRouter(prefix="/api/users", tags=["privacy"])


@router.get("/me/export")
@limiter.limit("20/minute")
def export_my_data(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Export signed-in user's recorded data (profile, workspaces, tasks, comments, time logs)."""
    memberships = db.scalars(
        select(Membership).where(Membership.user_id == user.id)
    ).all()
    ws_ids = [m.workspace_id for m in memberships]
    workspaces = (
        db.scalars(select(Workspace).where(Workspace.id.in_(ws_ids))).all() if ws_ids else []
    )
    ws_map = {w.id: w for w in workspaces}

    tasks = db.scalars(
        select(Task).where(
            (Task.assignee_id == user.id) | (Task.created_by == user.id)
        )
    ).all()
    comments = db.scalars(select(TaskComment).where(TaskComment.user_id == user.id)).all()
    time_entries = db.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id)).all()

    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "skills": list(user.skills or []),
            "is_demo": bool(user.is_demo),
            "created_at": user.created_at.isoformat(),
        },
        "memberships": [
            {
                "workspace_id": m.workspace_id,
                "workspace_name": ws_map[m.workspace_id].name if m.workspace_id in ws_map else None,
                "role": m.role,
                "joined_at": m.created_at.isoformat(),
            }
            for m in memberships
        ],
        "tasks": [
            {
                "id": t.id,
                "project_id": t.project_id,
                "title": t.title,
                "status": t.status,
                "weight": t.weight,
                "source_quote": t.source_quote,
                "created_at": t.created_at.isoformat(),
            }
            for t in tasks
        ],
        "comments": [
            {
                "id": c.id,
                "task_id": c.task_id,
                "body": c.body,
                "created_at": c.created_at.isoformat(),
            }
            for c in comments
        ],
        "time_entries": [
            {
                "id": te.id,
                "task_id": te.task_id,
                "started_at": te.started_at.isoformat(),
                "ended_at": te.ended_at.isoformat() if te.ended_at else None,
                "minutes": te.minutes,
                "note": te.note,
                "source": te.source,
            }
            for te in time_entries
        ],
    }


@router.delete("/me")
@limiter.limit("10/minute")
def delete_my_account(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete signed-in user account, sessions, comments, time logs, and sole-owner workspaces."""
    memberships = db.scalars(
        select(Membership).where(Membership.user_id == user.id)
    ).all()

    sole_workspaces: list[Workspace] = []
    shared_successor: dict[str, str] = {}

    for m in memberships:
        member_count = int(
            db.scalar(
                select(func.count())
                .select_from(Membership)
                .where(Membership.workspace_id == m.workspace_id)
            )
            or 0
        )
        if member_count <= 1:
            ws = db.get(Workspace, m.workspace_id)
            if ws is not None:
                sole_workspaces.append(ws)
            continue

        other_admins = db.scalars(
            select(Membership).where(
                Membership.workspace_id == m.workspace_id,
                Membership.role == "admin",
                Membership.user_id != user.id,
            )
        ).all()
        if m.role == "admin" and not other_admins:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Promote another admin in your shared workspace before deleting your account.",
            )
        if other_admins:
            shared_successor[m.workspace_id] = other_admins[0].user_id
        else:
            any_other = db.scalar(
                select(Membership).where(
                    Membership.workspace_id == m.workspace_id,
                    Membership.user_id != user.id,
                )
            )
            if any_other:
                shared_successor[m.workspace_id] = any_other.user_id

    # Delete solo workspaces cleanly first
    for ws in sole_workspaces:
        db.delete(ws)
    db.flush()

    # Transfer ownership on remaining shared-workspace rows so teammate boards stay intact
    default_successor = next(iter(shared_successor.values()), None)
    if default_successor:
        for proj in db.scalars(select(Project).where(Project.created_by == user.id)).all():
            proj.created_by = shared_successor.get(proj.workspace_id, default_successor)
        for t in db.scalars(select(Task).where(Task.created_by == user.id)).all():
            t.created_by = default_successor
        for inv in db.scalars(select(Invite).where(Invite.created_by == user.id)).all():
            inv.created_by = shared_successor.get(inv.workspace_id, default_successor)
        for act in db.scalars(select(ActivityLog).where(ActivityLog.user_id == user.id)).all():
            act.user_id = default_successor
        for ws in db.scalars(select(Workspace).where(Workspace.created_by == user.id)).all():
            ws.created_by = shared_successor.get(ws.id, default_successor)

    # Clear user personal rows (comments, time entries, sessions, memberships, user)
    for row in db.scalars(select(TaskComment).where(TaskComment.user_id == user.id)).all():
        db.delete(row)
    for row in db.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id)).all():
        db.delete(row)

    db.add(
        AuditLog(
            workspace_id=None,
            actor_user_id=user.id,
            action="user.account_deleted",
            target_id=user.id,
            metadata_json={"deleted_solo_workspaces": len(sole_workspaces)},
        )
    )
    db.delete(user)
    db.commit()
    clear_auth_cookies(response, request)
    return {"status": "account_deleted"}
