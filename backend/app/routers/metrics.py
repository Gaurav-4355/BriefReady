"""Recorded-activity contribution metrics, burndown, visibility filtering, and CSV export."""

import csv
import io
import os
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.db_models import Membership, Project, Task, TimeEntry, User, utcnow
from app.permissions import (
    ProjectContext,
    WorkspaceContext,
    require_project_member,
    require_workspace_member,
)

router = APIRouter(tags=["metrics"])

DISCLAIMER_TEXT = (
    "These numbers come only from recorded activity. Task sizes differ, so this is not a judgement of anyone's performance."
)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _parse_date_bounds(
    start: str | None,
    end: str | None,
) -> tuple[datetime | None, datetime | None]:
    start_dt: datetime | None = None
    end_dt: datetime | None = None
    if start:
        try:
            d = date.fromisoformat(start[:10])
            start_dt = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid 'start' date (expected YYYY-MM-DD).",
            ) from exc
    if end:
        try:
            d = date.fromisoformat(end[:10])
            end_dt = datetime(d.year, d.month, d.day, 23, 59, 59, 999999, tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid 'end' date (expected YYYY-MM-DD).",
            ) from exc
    if start_dt and end_dt and end_dt < start_dt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="'end' date must be on or after 'start' date.",
        )
    return start_dt, end_dt


def _members_see_all() -> bool:
    raw = os.getenv("FEATURE_MEMBER_VISIBILITY", "self").strip().lower()
    return raw in {"all", "true", "1", "yes", "team"}


def _in_range(dt: datetime | None, start_dt: datetime | None, end_dt: datetime | None) -> bool:
    if dt is None:
        return False
    u = _as_utc(dt)
    if start_dt and u < start_dt:
        return False
    if end_dt and u > end_dt:
        return False
    return True


def _compute_metrics_payload(
    db: Session,
    *,
    workspace_id: str,
    project_ids: list[str],
    scope_name: str,
    viewer_user_id: str,
    viewer_is_admin: bool,
    start_str: str | None,
    end_str: str | None,
    reference_now: datetime | None = None,
) -> dict[str, Any]:
    start_dt, end_dt = _parse_date_bounds(start_str, end_str)
    now = reference_now or utcnow()

    memberships = db.scalars(
        select(Membership).where(Membership.workspace_id == workspace_id)
    ).all()
    member_ids = [m.user_id for m in memberships]
    users = db.scalars(select(User).where(User.id.in_(member_ids))).all() if member_ids else []
    users_sorted = sorted(users, key=lambda u: (u.name.lower(), u.email.lower()))

    if project_ids:
        tasks = db.scalars(
            select(Task).where(
                Task.project_id.in_(project_ids),
                Task.approval_status == "approved",
                Task.archived_at.is_(None),
            )
        ).all()
        task_ids = [t.id for t in tasks]
        time_entries = (
            db.scalars(select(TimeEntry).where(TimeEntry.task_id.in_(task_ids))).all()
            if task_ids
            else []
        )
    else:
        tasks = []
        time_entries = []

    # Group completed, open, overdue, cycle time, on-time rate across team
    completed_tasks: list[Task] = []
    open_tasks: list[Task] = []
    overdue_tasks: list[Task] = []

    total_weight = sum(int(t.weight) for t in tasks)
    done_weight_all = sum(int(t.weight) for t in tasks if t.status == "Done" and t.completed_at is not None)

    for t in tasks:
        if t.status == "Done" and t.completed_at is not None:
            if not (start_dt or end_dt) or _in_range(t.completed_at, start_dt, end_dt):
                completed_tasks.append(t)
        else:
            open_tasks.append(t)
            due_u = _as_utc(t.due_date)
            if due_u is not None and due_u.date() < now.date():
                overdue_tasks.append(t)

    # On-time rate: completed_at.date() <= due_date.date() ONLY for tasks that had a due_date
    on_time_eligible = [t for t in completed_tasks if t.due_date is not None]
    on_time_hits = [
        t
        for t in on_time_eligible
        if _as_utc(t.completed_at).date() <= _as_utc(t.due_date).date()
    ]
    on_time_rate = (
        round((len(on_time_hits) / len(on_time_eligible)) * 100.0, 1)
        if on_time_eligible
        else None
    )

    cycle_hours = [
        max(0.0, (_as_utc(t.completed_at) - _as_utc(t.created_at)).total_seconds() / 3600.0)
        for t in completed_tasks
    ]
    avg_cycle_hours = round(sum(cycle_hours) / len(cycle_hours), 2) if cycle_hours else None

    filtered_entries = [
        te
        for te in time_entries
        if te.minutes is not None
        and (not (start_dt or end_dt) or _in_range(te.started_at, start_dt, end_dt))
    ]
    total_minutes = sum(int(te.minutes or 0) for te in filtered_entries)

    # Per-member recorded totals (sorted alphabetically by name — NEVER ranked)
    comp_count_by_user: dict[str, int] = defaultdict(int)
    comp_weight_by_user: dict[str, int] = defaultdict(int)
    open_by_user: dict[str, int] = defaultdict(int)
    minutes_by_user: dict[str, int] = defaultdict(int)

    for t in completed_tasks:
        if t.assignee_id:
            comp_count_by_user[t.assignee_id] += 1
            comp_weight_by_user[t.assignee_id] += int(t.weight)

    for t in open_tasks:
        if t.assignee_id:
            open_by_user[t.assignee_id] += 1

    for te in filtered_entries:
        minutes_by_user[te.user_id] += int(te.minutes or 0)

    all_member_rows = [
        {
            "user_id": u.id,
            "name": u.name,
            "completed_count": comp_count_by_user[u.id],
            "completed_weight": comp_weight_by_user[u.id],
            "open_tasks": open_by_user[u.id],
            "time_logged_minutes": minutes_by_user[u.id],
        }
        for u in users_sorted
    ]

    can_view_all = viewer_is_admin or _members_see_all()
    visible_member_rows = (
        all_member_rows
        if can_view_all
        else [row for row in all_member_rows if row["user_id"] == viewer_user_id]
    )

    # Completed over time & Burndown series
    completed_by_day: dict[str, dict[str, int]] = defaultdict(lambda: {"count": 0, "weight": 0})
    for t in completed_tasks:
        day_key = _as_utc(t.completed_at).date().isoformat()
        completed_by_day[day_key]["count"] += 1
        completed_by_day[day_key]["weight"] += int(t.weight)

    all_dates: set[date] = set()
    if start_dt and end_dt:
        cur = start_dt.date()
        end_d = end_dt.date()
        # Cap daily points to 90 days so long ranges remain fast
        while cur <= end_d and len(all_dates) < 90:
            all_dates.add(cur)
            cur += timedelta(days=1)
    else:
        for t in tasks:
            all_dates.add(_as_utc(t.created_at).date())
            if t.completed_at is not None:
                all_dates.add(_as_utc(t.completed_at).date())

    sorted_days = sorted(all_dates)
    completed_over_time = []
    burndown = []
    for d in sorted_days:
        iso = d.isoformat()
        day_comp = completed_by_day.get(iso, {"count": 0, "weight": 0})
        completed_over_time.append(
            {
                "date": iso,
                "completed_count": day_comp["count"],
                "completed_weight": day_comp["weight"],
            }
        )
        created_up_to = sum(
            int(t.weight) for t in tasks if _as_utc(t.created_at).date() <= d
        )
        done_up_to = sum(
            int(t.weight)
            for t in tasks
            if t.status == "Done" and t.completed_at is not None and _as_utc(t.completed_at).date() <= d
        )
        burndown.append(
            {
                "date": iso,
                "remaining_weight": max(0, created_up_to - done_up_to),
                "done_weight": done_up_to,
            }
        )

    progress_pct = round((done_weight_all / total_weight) * 100.0, 1) if total_weight > 0 else 0.0

    return {
        "scope": scope_name,
        "disclaimer": DISCLAIMER_TEXT,
        "visibility": "all" if can_view_all else "self",
        "team_totals": {
            "total_tasks": len(tasks),
            "completed_count": len(completed_tasks),
            "open_tasks": len(open_tasks),
            "overdue_tasks": len(overdue_tasks),
            "total_weight": total_weight,
            "done_weight": done_weight_all,
            "progress_pct": progress_pct,
            "on_time_rate": on_time_rate,
            "on_time_eligible_count": len(on_time_eligible),
            "avg_cycle_hours": avg_cycle_hours,
            "time_logged_minutes": total_minutes,
        },
        "members_detail": visible_member_rows,
        "completed_over_time": completed_over_time,
        "burndown": burndown,
    }


def _render_csv(payload: dict[str, Any]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Notice", payload["disclaimer"]])
    writer.writerow([])
    totals = payload["team_totals"]
    writer.writerow(["Team Metric", "Value"])
    for key in (
        "total_tasks",
        "completed_count",
        "open_tasks",
        "overdue_tasks",
        "total_weight",
        "done_weight",
        "progress_pct",
        "on_time_rate",
        "avg_cycle_hours",
        "time_logged_minutes",
    ):
        writer.writerow([key, "" if totals[key] is None else totals[key]])

    writer.writerow([])
    writer.writerow(["Member", "Completed Count", "Completed Weight", "Open Tasks", "Time Logged (min)"])
    for row in payload["members_detail"]:
        writer.writerow(
            [
                row["name"],
                row["completed_count"],
                row["completed_weight"],
                row["open_tasks"],
                row["time_logged_minutes"],
            ]
        )
    return buf.getvalue()


@router.get("/api/workspaces/{workspace_id}/metrics")
def get_workspace_metrics(
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    ctx: WorkspaceContext = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return recorded-activity contribution metrics across all projects in a workspace."""
    project_ids = list(
        db.scalars(select(Project.id).where(Project.workspace_id == ctx.workspace.id)).all()
    )
    return _compute_metrics_payload(
        db,
        workspace_id=ctx.workspace.id,
        project_ids=project_ids,
        scope_name=ctx.workspace.name,
        viewer_user_id=ctx.user.id,
        viewer_is_admin=ctx.is_admin,
        start_str=start,
        end_str=end,
    )


@router.get("/api/projects/{project_id}/metrics")
def get_project_metrics(
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    pctx: ProjectContext = Depends(require_project_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return recorded-activity contribution metrics for a single project."""
    return _compute_metrics_payload(
        db,
        workspace_id=pctx.workspace.id,
        project_ids=[pctx.project.id],
        scope_name=pctx.project.name,
        viewer_user_id=pctx.user.id,
        viewer_is_admin=pctx.is_admin,
        start_str=start,
        end_str=end,
    )


@router.get("/api/workspaces/{workspace_id}/metrics/csv")
def export_workspace_metrics_csv(
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    ctx: WorkspaceContext = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> Response:
    """Export workspace metrics as a downloadable CSV report."""
    payload = get_workspace_metrics(start=start, end=end, ctx=ctx, db=db)
    csv_text = _render_csv(payload)
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="workspace-metrics.csv"'},
    )


@router.get("/api/projects/{project_id}/metrics/csv")
def export_project_metrics_csv(
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    pctx: ProjectContext = Depends(require_project_member),
    db: Session = Depends(get_db),
) -> Response:
    """Export project metrics as a downloadable CSV report."""
    payload = get_project_metrics(start=start, end=end, pctx=pctx, db=db)
    csv_text = _render_csv(payload)
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="project-metrics.csv"'},
    )
