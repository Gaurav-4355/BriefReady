"""Kanban boards, fractional-ordered tasks, optimistic concurrency, time tracking, and real-time sync."""

from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import db as app_db
from app.auth import SESSION_COOKIE_NAME, get_active_session_from_token, get_current_user, require_csrf
from app.db import get_db
from app.db_models import (
    ActivityLog,
    AuditLog,
    Membership,
    Project,
    Task,
    TaskChecklistItem,
    TaskComment,
    TimeEntry,
    User,
    utcnow,
)
from app.permissions import (
    ProjectContext,
    WorkspaceContext,
    ensure_task_write_allowed,
    require_project_admin_csrf,
    require_project_member,
    require_project_member_csrf,
    require_workspace_admin_csrf,
    require_workspace_member,
    resolve_project_context,
)
from app.realtime import manager

router = APIRouter(tags=["kanban"])

COLUMNS: tuple[str, ...] = (
    "Backlog",
    "To Do",
    "In Progress",
    "Review",
    "Done",
    "Waiting for client",
)
ColumnStatus = Literal[
    "Backlog",
    "To Do",
    "In Progress",
    "Review",
    "Done",
    "Waiting for client",
]
TaskPriority = Literal["low", "medium", "high"]

MAX_MANUAL_MINUTES = 24 * 60


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _record_activity(
    db: Session,
    *,
    project_id: str,
    task_id: str | None,
    user_id: str,
    action: str,
    summary: str,
    before_json: dict[str, Any] | None = None,
    after_json: dict[str, Any] | None = None,
) -> ActivityLog:
    entry = ActivityLog(
        project_id=project_id,
        task_id=task_id,
        user_id=user_id,
        action=action,
        summary=summary[:1000],
        before_json=before_json,
        after_json=after_json,
    )
    db.add(entry)
    return entry


def _serialize_checklist(item: TaskChecklistItem) -> dict[str, Any]:
    return {
        "id": item.id,
        "task_id": item.task_id,
        "text": item.text,
        "done": bool(item.done),
        "position": float(item.position),
        "created_at": item.created_at.isoformat(),
    }


def _serialize_comment(comment: TaskComment, user_map: dict[str, User]) -> dict[str, Any]:
    author = user_map.get(comment.user_id)
    return {
        "id": comment.id,
        "task_id": comment.task_id,
        "user_id": comment.user_id,
        "author_name": author.name if author else "Teammate",
        "author_avatar_url": author.avatar_url if author else None,
        "body": comment.body,
        "created_at": comment.created_at.isoformat(),
    }


def _serialize_time_entry(entry: TimeEntry, user_map: dict[str, User]) -> dict[str, Any]:
    author = user_map.get(entry.user_id)
    return {
        "id": entry.id,
        "task_id": entry.task_id,
        "user_id": entry.user_id,
        "user_name": author.name if author else "Teammate",
        "started_at": _as_utc(entry.started_at).isoformat(),
        "ended_at": _as_utc(entry.ended_at).isoformat() if entry.ended_at else None,
        "minutes": entry.minutes,
        "note": entry.note,
        "source": entry.source,
        "created_at": _as_utc(entry.created_at).isoformat(),
    }


def _serialize_task(task: Task, user_map: dict[str, User]) -> dict[str, Any]:
    assignee = user_map.get(task.assignee_id) if task.assignee_id else None
    creator = user_map.get(task.created_by)
    total_minutes = sum((te.minutes or 0) for te in task.time_entries)
    return {
        "id": task.id,
        "project_id": task.project_id,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "position": float(task.position),
        "assignee_id": task.assignee_id,
        "assignee_name": assignee.name if assignee else None,
        "assignee_avatar_url": assignee.avatar_url if assignee else None,
        "created_by": task.created_by,
        "creator_name": creator.name if creator else None,
        "priority": task.priority,
        "due_date": _as_utc(task.due_date).isoformat() if task.due_date else None,
        "labels": list(task.labels or []),
        "weight": int(task.weight),
        "source_point_id": task.source_point_id,
        "source_quote": task.source_quote,
        "linked_question_id": task.linked_question_id,
        "approval_status": task.approval_status,
        "approved_by": task.approved_by,
        "approved_at": _as_utc(task.approved_at).isoformat() if task.approved_at else None,
        "version": int(task.version),
        "created_at": _as_utc(task.created_at).isoformat(),
        "updated_at": _as_utc(task.updated_at).isoformat(),
        "completed_at": _as_utc(task.completed_at).isoformat() if task.completed_at else None,
        "archived_at": _as_utc(task.archived_at).isoformat() if task.archived_at else None,
        "checklist_items": [_serialize_checklist(c) for c in task.checklist_items],
        "comments": [_serialize_comment(c, user_map) for c in task.comments],
        "time_entries": [_serialize_time_entry(t, user_map) for t in task.time_entries],
        "total_minutes": total_minutes,
    }


def _serialize_activity(row: ActivityLog, user_map: dict[str, User]) -> dict[str, Any]:
    actor = user_map.get(row.user_id)
    return {
        "id": row.id,
        "project_id": row.project_id,
        "task_id": row.task_id,
        "user_id": row.user_id,
        "user_name": actor.name if actor else "Teammate",
        "action": row.action,
        "summary": row.summary,
        "before_json": row.before_json,
        "after_json": row.after_json,
        "created_at": _as_utc(row.created_at).isoformat(),
    }


def _workspace_user_map(db: Session, workspace_id: str) -> dict[str, User]:
    rows = db.scalars(
        select(User)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.workspace_id == workspace_id)
    ).all()
    return {u.id: u for u in rows}


def _assert_workspace_assignee(db: Session, workspace_id: str, assignee_id: str | None) -> None:
    if assignee_id is None:
        return
    member = db.scalar(
        select(Membership).where(
            Membership.workspace_id == workspace_id,
            Membership.user_id == assignee_id,
        )
    )
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Assignee must be a member of this workspace.",
        )


def _compute_next_position(db: Session, project_id: str, col_status: str) -> float:
    max_pos = db.scalar(
        select(func.max(Task.position)).where(
            Task.project_id == project_id,
            Task.status == col_status,
            Task.archived_at.is_(None),
        )
    )
    return float(max_pos + 1024.0) if max_pos is not None else 1024.0


def _compute_fractional_position(
    db: Session,
    project_id: str,
    col_status: str,
    task_id: str,
    before_task_id: str | None,
    after_task_id: str | None,
    explicit_position: float | None,
) -> float:
    if explicit_position is not None:
        return float(explicit_position)

    peers = db.scalars(
        select(Task)
        .where(
            Task.project_id == project_id,
            Task.status == col_status,
            Task.archived_at.is_(None),
            Task.id != task_id,
        )
        .order_by(Task.position.asc(), Task.created_at.asc())
    ).all()

    pos_map = {t.id: float(t.position) for t in peers}
    before_pos = pos_map.get(before_task_id) if before_task_id else None
    after_pos = pos_map.get(after_task_id) if after_task_id else None

    if after_pos is not None and before_pos is not None:
        return (after_pos + before_pos) / 2.0
    if before_pos is not None:
        # Place right before `before_task_id`.
        idx = next((i for i, t in enumerate(peers) if t.id == before_task_id), None)
        if idx is not None and idx > 0:
            return (float(peers[idx - 1].position) + before_pos) / 2.0
        return before_pos / 2.0
    if after_pos is not None:
        # Place right after `after_task_id`.
        idx = next((i for i, t in enumerate(peers) if t.id == after_task_id), None)
        if idx is not None and idx + 1 < len(peers):
            return (after_pos + float(peers[idx + 1].position)) / 2.0
        return after_pos + 1024.0

    if not peers:
        return 1024.0
    return float(peers[-1].position) + 1024.0


def _load_task_and_context(task_id: str, user: User, db: Session) -> tuple[Task, ProjectContext]:
    task = db.get(Task, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    pctx = resolve_project_context(task.project_id, user, db)
    return task, pctx


# ---------- Pydantic schemas ----------


class ProjectCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    description: str = Field(default="", max_length=2000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Project name must be at least 2 characters.")
        return cleaned


class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=240)
    description: str = Field(default="", max_length=5000)
    status: ColumnStatus = "Backlog"
    priority: TaskPriority = "medium"
    due_date: datetime | None = None
    labels: list[str] = Field(default_factory=list, max_length=12)
    assignee_id: str | None = None
    weight: int = Field(default=1, ge=1, le=20)
    position: float | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned

    @field_validator("labels")
    @classmethod
    def clean_labels(cls, values: list[str]) -> list[str]:
        out: list[str] = []
        seen: set[str] = set()
        for raw in values:
            tag = raw.strip()[:30]
            if tag and tag.lower() not in seen:
                seen.add(tag.lower())
                out.append(tag)
        return out


class TaskUpdateRequest(BaseModel):
    version: int = Field(..., ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=5000)
    status: ColumnStatus | None = None
    priority: TaskPriority | None = None
    due_date: datetime | None = None
    clear_due_date: bool = False
    labels: list[str] | None = Field(default=None, max_length=12)
    weight: int | None = Field(default=None, ge=1, le=20)
    archived: bool | None = None


class TaskMoveRequest(BaseModel):
    version: int = Field(..., ge=1)
    status: ColumnStatus
    before_task_id: str | None = None
    after_task_id: str | None = None
    position: float | None = None


class TaskAssignRequest(BaseModel):
    version: int = Field(..., ge=1)
    assignee_id: str | None = None


class ChecklistCreateRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=300)

    @field_validator("text")
    @classmethod
    def clean_text(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Checklist text cannot be empty.")
        return cleaned


class ChecklistUpdateRequest(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=300)
    done: bool | None = None


class CommentCreateRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)

    @field_validator("body")
    @classmethod
    def clean_body(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Comment cannot be empty.")
        return cleaned


class TimerStartRequest(BaseModel):
    note: str = Field(default="", max_length=400)


class ManualTimeEntryRequest(BaseModel):
    started_at: datetime
    ended_at: datetime
    note: str = Field(default="", max_length=400)


# ---------- Project endpoints ----------


@router.get("/api/workspaces/{workspace_id}/projects")
def list_projects(
    ctx: WorkspaceContext = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """List projects in a workspace."""
    projects = db.scalars(
        select(Project)
        .where(Project.workspace_id == ctx.workspace.id)
        .order_by(Project.created_at.desc())
    ).all()

    out = []
    for p in projects:
        task_count = int(
            db.scalar(
                select(func.count())
                .select_from(Task)
                .where(Task.project_id == p.id, Task.archived_at.is_(None))
            )
            or 0
        )
        out.append(
            {
                "id": p.id,
                "workspace_id": p.workspace_id,
                "name": p.name,
                "description": p.description,
                "consent_stored_text": bool(p.consent_stored_text),
                "has_brief": p.brief_snapshot is not None,
                "task_count": task_count,
                "created_at": _as_utc(p.created_at).isoformat(),
            }
        )
    return out


@router.post("/api/workspaces/{workspace_id}/projects", status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreateRequest,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create an empty Kanban project in the workspace (admin only)."""
    project = Project(
        workspace_id=ctx.workspace.id,
        name=payload.name,
        description=payload.description.strip(),
        consent_stored_text=False,
        created_by=ctx.user.id,
    )
    db.add(project)
    db.flush()
    _record_activity(
        db,
        project_id=project.id,
        task_id=None,
        user_id=ctx.user.id,
        action="project.created",
        summary=f"Created project '{project.name}'",
    )
    db.commit()
    db.refresh(project)
    return {
        "id": project.id,
        "workspace_id": project.workspace_id,
        "name": project.name,
        "description": project.description,
        "consent_stored_text": bool(project.consent_stored_text),
        "has_brief": False,
        "task_count": 0,
        "created_at": _as_utc(project.created_at).isoformat(),
    }


@router.get("/api/projects/{project_id}")
def get_project_board(
    include_archived: bool = False,
    pctx: ProjectContext = Depends(require_project_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return full board state: columns, tasks, members, recent activity, and presence."""
    user_map = _workspace_user_map(db, pctx.workspace.id)
    stmt = (
        select(Task)
        .where(
            Task.project_id == pctx.project.id,
            Task.approval_status == "approved",
        )
        .order_by(Task.position.asc(), Task.created_at.asc())
    )
    if not include_archived:
        stmt = stmt.where(Task.archived_at.is_(None))
    tasks = db.scalars(stmt).all()

    activity = db.scalars(
        select(ActivityLog)
        .where(ActivityLog.project_id == pctx.project.id)
        .order_by(ActivityLog.created_at.desc())
        .limit(60)
    ).all()

    members = [
        {
            "user_id": u.id,
            "name": u.name,
            "email": u.email,
            "avatar_url": u.avatar_url,
            "skills": list(u.skills or []),
        }
        for u in user_map.values()
    ]

    return {
        "project": {
            "id": pctx.project.id,
            "workspace_id": pctx.project.workspace_id,
            "name": pctx.project.name,
            "description": pctx.project.description,
            "consent_stored_text": bool(pctx.project.consent_stored_text),
            "has_brief": pctx.project.brief_snapshot is not None,
            "brief_snapshot": pctx.project.brief_snapshot,
            "my_role": pctx.workspace_ctx.role,
        },
        "columns": list(COLUMNS),
        "tasks": [_serialize_task(t, user_map) for t in tasks],
        "members": members,
        "activity": [_serialize_activity(a, user_map) for a in activity],
        "presence": manager.get_presence(pctx.project.id),
        "server_time": utcnow().isoformat(),
    }


@router.delete("/api/projects/{project_id}")
def delete_project(
    pctx: ProjectContext = Depends(require_project_admin_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete a project and all its tasks (admin only)."""
    db.add(
        AuditLog(
            workspace_id=pctx.workspace.id,
            actor_user_id=pctx.user.id,
            action="project.deleted",
            target_id=pctx.project.id,
            metadata_json={"name": pctx.project.name},
        )
    )
    db.delete(pctx.project)
    db.commit()
    return {"status": "deleted"}


# ---------- Task endpoints ----------


@router.post("/api/projects/{project_id}/tasks", status_code=status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreateRequest,
    pctx: ProjectContext = Depends(require_project_member_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create a task on the board. Only admins can set weight other than 1."""
    if payload.weight != 1 and not pctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only workspace admins can set custom task weights.",
        )
    _assert_workspace_assignee(db, pctx.workspace.id, payload.assignee_id)

    pos = (
        float(payload.position)
        if payload.position is not None
        else _compute_next_position(db, pctx.project.id, payload.status)
    )
    now = utcnow()
    task = Task(
        project_id=pctx.project.id,
        title=payload.title,
        description=payload.description.strip(),
        status=payload.status,
        position=pos,
        assignee_id=payload.assignee_id,
        created_by=pctx.user.id,
        priority=payload.priority,
        due_date=_as_utc(payload.due_date),
        labels=payload.labels,
        weight=payload.weight,
        approval_status="approved",
        version=1,
        created_at=now,
        updated_at=now,
        completed_at=now if payload.status == "Done" else None,
    )
    db.add(task)
    db.flush()
    _record_activity(
        db,
        project_id=pctx.project.id,
        task_id=task.id,
        user_id=pctx.user.id,
        action="task.created",
        summary=f"Created task '{task.title}' in {task.status}",
        after_json={"status": task.status, "title": task.title, "weight": task.weight},
    )
    db.commit()
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    serialized = _serialize_task(task, user_map)
    manager.notify_project(pctx.project.id, "task.created", {"task": serialized})
    return serialized


@router.patch("/api/tasks/{task_id}")
def update_task(
    task_id: str,
    payload: TaskUpdateRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update task fields with optimistic concurrency (version check)."""
    task, pctx = _load_task_and_context(task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    if payload.version != task.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Task was updated by someone else. Refresh to load the latest version.",
        )

    if payload.weight is not None and payload.weight != task.weight and not pctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only workspace admins can change task weight.",
        )

    before = {
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "weight": task.weight,
        "archived": task.archived_at is not None,
    }
    now = utcnow()

    if payload.title is not None:
        task.title = payload.title
    if payload.description is not None:
        task.description = payload.description.strip()
    if payload.priority is not None:
        task.priority = payload.priority
    if payload.clear_due_date:
        task.due_date = None
    elif payload.due_date is not None:
        task.due_date = _as_utc(payload.due_date)
    if payload.labels is not None:
        task.labels = payload.labels
    if payload.weight is not None:
        task.weight = payload.weight
    if payload.archived is True:
        task.archived_at = now
    elif payload.archived is False:
        task.archived_at = None

    if payload.status is not None and payload.status != task.status:
        old_status = task.status
        task.status = payload.status
        if payload.status == "Done":
            task.completed_at = now
        elif old_status == "Done":
            task.completed_at = None

    task.version += 1
    task.updated_at = now

    after = {
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "weight": task.weight,
        "archived": task.archived_at is not None,
    }
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="task.updated",
        summary=f"Updated '{task.title}'",
        before_json=before,
        after_json=after,
    )
    db.commit()
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    serialized = _serialize_task(task, user_map)
    manager.notify_project(task.project_id, "task.updated", {"task": serialized})
    return serialized


@router.post("/api/tasks/{task_id}/move")
def move_task(
    task_id: str,
    payload: TaskMoveRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Move a task across columns or reorder using fractional positioning."""
    task, pctx = _load_task_and_context(task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    if payload.version != task.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Concurrent move conflict. Refresh the board before moving this card.",
        )

    old_status = task.status
    old_pos = float(task.position)
    new_pos = _compute_fractional_position(
        db,
        task.project_id,
        payload.status,
        task.id,
        payload.before_task_id,
        payload.after_task_id,
        payload.position,
    )
    now = utcnow()
    task.status = payload.status
    task.position = new_pos
    task.version += 1
    task.updated_at = now

    if payload.status == "Done" and old_status != "Done":
        task.completed_at = now
    elif payload.status != "Done" and old_status == "Done":
        task.completed_at = None

    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="task.moved",
        summary=f"Moved '{task.title}' ({old_status} -> {task.status})",
        before_json={"status": old_status, "position": old_pos},
        after_json={"status": task.status, "position": new_pos},
    )
    db.commit()
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    serialized = _serialize_task(task, user_map)
    manager.notify_project(task.project_id, "task.moved", {"task": serialized})
    return serialized


@router.post("/api/tasks/{task_id}/assign")
def assign_task(
    task_id: str,
    payload: TaskAssignRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Assign or unassign a task (admin or task owner/creator)."""
    task, pctx = _load_task_and_context(task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    if payload.version != task.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Task was modified concurrently. Refresh and try again.",
        )
    _assert_workspace_assignee(db, pctx.workspace.id, payload.assignee_id)

    old_assignee = task.assignee_id
    task.assignee_id = payload.assignee_id
    task.version += 1
    task.updated_at = utcnow()

    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="task.assigned",
        summary=f"Updated assignee on '{task.title}'",
        before_json={"assignee_id": old_assignee},
        after_json={"assignee_id": task.assignee_id},
    )
    db.commit()
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    serialized = _serialize_task(task, user_map)
    manager.notify_project(task.project_id, "task.updated", {"task": serialized})
    return serialized


@router.delete("/api/tasks/{task_id}")
def delete_task(
    task_id: str,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete a task (admin or creator/assignee)."""
    task, pctx = _load_task_and_context(task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    project_id = task.project_id
    title = task.title
    _record_activity(
        db,
        project_id=project_id,
        task_id=None,
        user_id=user.id,
        action="task.deleted",
        summary=f"Deleted task '{title}'",
        before_json={"task_id": task.id, "title": title, "status": task.status},
    )
    db.delete(task)
    db.commit()
    manager.notify_project(project_id, "task.deleted", {"task_id": task_id})
    return {"status": "deleted"}


# ---------- Checklist & Comments ----------


@router.post("/api/tasks/{task_id}/checklist", status_code=status.HTTP_201_CREATED)
def add_checklist_item(
    task_id: str,
    payload: ChecklistCreateRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Add a checklist sub-item to a task."""
    task, pctx = _load_task_and_context(task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    max_pos = db.scalar(
        select(func.max(TaskChecklistItem.position)).where(TaskChecklistItem.task_id == task.id)
    )
    item = TaskChecklistItem(
        task_id=task.id,
        text=payload.text,
        done=False,
        position=float(max_pos + 1024.0) if max_pos is not None else 1024.0,
    )
    db.add(item)
    task.updated_at = utcnow()
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="checklist.added",
        summary=f"Added checklist item '{payload.text}' on '{task.title}'",
    )
    db.commit()
    db.refresh(item)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return _serialize_checklist(item)


@router.patch("/api/checklist-items/{item_id}")
def update_checklist_item(
    item_id: str,
    payload: ChecklistUpdateRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Toggle or rename a checklist item."""
    item = db.get(TaskChecklistItem, item_id)
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checklist item not found.")
    task, pctx = _load_task_and_context(item.task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    if payload.text is not None:
        item.text = payload.text
    if payload.done is not None:
        item.done = payload.done
    task.updated_at = utcnow()
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="checklist.updated",
        summary=f"Updated checklist '{item.text}' ({'done' if item.done else 'pending'})",
    )
    db.commit()
    db.refresh(item)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return _serialize_checklist(item)


@router.delete("/api/checklist-items/{item_id}")
def delete_checklist_item(
    item_id: str,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete a checklist item."""
    item = db.get(TaskChecklistItem, item_id)
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checklist item not found.")
    task, pctx = _load_task_and_context(item.task_id, user, db)
    ensure_task_write_allowed(pctx.workspace_ctx, task.assignee_id, task.created_by)

    db.delete(item)
    task.updated_at = utcnow()
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="checklist.deleted",
        summary=f"Removed checklist item on '{task.title}'",
    )
    db.commit()
    db.refresh(task)
    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return {"status": "deleted"}


@router.post("/api/tasks/{task_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(
    task_id: str,
    payload: CommentCreateRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Post a plain-text comment on a task (any workspace member)."""
    task, pctx = _load_task_and_context(task_id, user, db)
    comment = TaskComment(task_id=task.id, user_id=user.id, body=payload.body)
    db.add(comment)
    task.updated_at = utcnow()
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="comment.created",
        summary=f"Commented on '{task.title}'",
    )
    db.commit()
    db.refresh(comment)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    serialized = _serialize_comment(comment, user_map)
    manager.notify_project(
        task.project_id,
        "comment.created",
        {"task": _serialize_task(task, user_map), "comment": serialized},
    )
    return serialized


# ---------- Time entries ----------


def _check_time_overlap(
    db: Session,
    *,
    user_id: str,
    new_start: datetime,
    new_end: datetime,
) -> None:
    existing = db.scalars(
        select(TimeEntry).where(TimeEntry.user_id == user_id)
    ).all()
    now = utcnow()
    for row in existing:
        row_start = _as_utc(row.started_at)
        row_end = _as_utc(row.ended_at) if row.ended_at is not None else now
        if row_start < new_end and new_start < row_end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Time entry overlaps with an existing time log for your account.",
            )


@router.post("/api/tasks/{task_id}/time-entries/start", status_code=status.HTTP_201_CREATED)
def start_timer(
    task_id: str,
    payload: TimerStartRequest | None = None,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Start a live timer on a task for the signed-in member."""
    task, pctx = _load_task_and_context(task_id, user, db)
    running = db.scalar(
        select(TimeEntry).where(
            TimeEntry.user_id == user.id,
            TimeEntry.ended_at.is_(None),
        )
    )
    if running is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already have an active timer running. Stop it first.",
        )

    entry = TimeEntry(
        task_id=task.id,
        user_id=user.id,
        started_at=utcnow(),
        ended_at=None,
        minutes=None,
        note=(payload.note.strip() if payload else ""),
        source="timer",
    )
    db.add(entry)
    task.updated_at = utcnow()
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="time.started",
        summary=f"Started timer on '{task.title}'",
    )
    db.commit()
    db.refresh(entry)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return _serialize_time_entry(entry, user_map)


@router.post("/api/time-entries/{entry_id}/stop")
def stop_timer(
    entry_id: str,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Stop an active timer and record elapsed minutes (max 24h)."""
    entry = db.get(TimeEntry, entry_id)
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Time entry not found.")
    task, pctx = _load_task_and_context(entry.task_id, user, db)
    if entry.user_id != user.id and not pctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only stop your own timer.",
        )
    if entry.ended_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Timer is already stopped.")

    now = utcnow()
    started = _as_utc(entry.started_at)
    elapsed_min = max(1, int(round((now - started).total_seconds() / 60.0)))
    if elapsed_min > MAX_MANUAL_MINUTES:
        elapsed_min = MAX_MANUAL_MINUTES

    entry.ended_at = now
    entry.minutes = elapsed_min
    task.updated_at = now
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="time.stopped",
        summary=f"Stopped timer ({elapsed_min} min) on '{task.title}'",
    )
    db.commit()
    db.refresh(entry)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return _serialize_time_entry(entry, user_map)


@router.post("/api/tasks/{task_id}/time-entries/manual", status_code=status.HTTP_201_CREATED)
def log_manual_time(
    task_id: str,
    payload: ManualTimeEntryRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Log manual work time with future, >24h, and overlap validation."""
    task, pctx = _load_task_and_context(task_id, user, db)
    now = utcnow()
    started = _as_utc(payload.started_at)
    ended = _as_utc(payload.ended_at)

    if started > now or ended > now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Time entries cannot be in the future.",
        )
    if ended <= started:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End time must be after start time.",
        )
    if ended - started > timedelta(hours=24):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A single time entry cannot exceed 24 hours.",
        )

    _check_time_overlap(db, user_id=user.id, new_start=started, new_end=ended)

    minutes = max(1, int(round((ended - started).total_seconds() / 60.0)))
    entry = TimeEntry(
        task_id=task.id,
        user_id=user.id,
        started_at=started,
        ended_at=ended,
        minutes=minutes,
        note=payload.note.strip(),
        source="manual",
    )
    db.add(entry)
    task.updated_at = now
    _record_activity(
        db,
        project_id=task.project_id,
        task_id=task.id,
        user_id=user.id,
        action="time.manual",
        summary=f"Logged {minutes} min on '{task.title}'",
    )
    db.commit()
    db.refresh(entry)
    db.refresh(task)

    user_map = _workspace_user_map(db, pctx.workspace.id)
    manager.notify_project(task.project_id, "task.updated", {"task": _serialize_task(task, user_map)})
    return _serialize_time_entry(entry, user_map)


# ---------- Polling fallback + WebSocket ----------


@router.get("/api/projects/{project_id}/changes")
def poll_project_changes(
    since: str | None = Query(default=None),
    pctx: ProjectContext = Depends(require_project_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Polling fallback returning tasks & activity updated since an ISO timestamp."""
    since_dt: datetime | None = None
    if since:
        try:
            normalized = since.replace("Z", "+00:00")
            since_dt = _as_utc(datetime.fromisoformat(normalized))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid 'since' timestamp format.",
            ) from exc

    user_map = _workspace_user_map(db, pctx.workspace.id)
    task_stmt = select(Task).where(
        Task.project_id == pctx.project.id,
        Task.approval_status == "approved",
        Task.archived_at.is_(None),
    )
    act_stmt = select(ActivityLog).where(ActivityLog.project_id == pctx.project.id)
    if since_dt is not None:
        task_stmt = task_stmt.where(Task.updated_at > since_dt)
        act_stmt = act_stmt.where(ActivityLog.created_at > since_dt)

    tasks = db.scalars(task_stmt.order_by(Task.position.asc())).all()
    activity = db.scalars(act_stmt.order_by(ActivityLog.created_at.desc()).limit(50)).all()
    return {
        "tasks": [_serialize_task(t, user_map) for t in tasks],
        "activity": [_serialize_activity(a, user_map) for a in activity],
        "presence": manager.get_presence(pctx.project.id),
        "server_time": utcnow().isoformat(),
    }


@router.websocket("/ws/projects/{project_id}")
async def project_websocket(websocket: WebSocket, project_id: str) -> None:
    """Cookie-authenticated real-time project board WebSocket."""
    raw_token = websocket.cookies.get(SESSION_COOKIE_NAME)
    db = app_db.SessionLocal()
    user_info: dict[str, Any] | None = None
    try:
        session_row = get_active_session_from_token(raw_token, db)
        if session_row is None:
            await websocket.close(code=4401)
            return
        user = db.get(User, session_row.user_id)
        project = db.get(Project, project_id)
        if user is None or project is None:
            await websocket.close(code=4403)
            return
        membership = db.scalar(
            select(Membership).where(
                Membership.workspace_id == project.workspace_id,
                Membership.user_id == user.id,
            )
        )
        if membership is None:
            await websocket.close(code=4403)
            return
        user_info = {
            "user_id": user.id,
            "name": user.name,
            "avatar_url": user.avatar_url,
        }
    finally:
        db.close()

    await manager.connect(project_id, websocket, **user_info)
    try:
        while True:
            # Keep socket alive and respond to simple client pings.
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong", "presence": manager.get_presence(project_id)})
    except WebSocketDisconnect:
        await manager.disconnect(project_id, websocket)
    except Exception:
        await manager.disconnect(project_id, websocket)
