"""Central RBAC permission layer for every workspace, project, task, and metrics endpoint."""

from dataclasses import dataclass

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_csrf
from app.db import get_db
from app.db_models import Membership, User, Workspace


@dataclass(frozen=True)
class WorkspaceContext:
    """Resolved authenticated user, workspace, and verified membership role."""

    user: User
    workspace: Workspace
    membership: Membership

    @property
    def role(self) -> str:
        return self.membership.role

    @property
    def is_admin(self) -> bool:
        return self.membership.role == "admin"


def resolve_workspace_context(
    workspace_id: str,
    user: User,
    db: Session,
) -> WorkspaceContext:
    """Load workspace and verify user membership; raises 404/403 on unauthorized/missing access."""
    workspace = db.get(Workspace, workspace_id)
    if workspace is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found.")

    membership = db.scalar(
        select(Membership).where(
            Membership.workspace_id == workspace_id,
            Membership.user_id == user.id,
        )
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )

    return WorkspaceContext(user=user, workspace=workspace, membership=membership)


def require_workspace_member(
    workspace_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkspaceContext:
    """FastAPI dependency requiring workspace membership (admin or member)."""
    return resolve_workspace_context(workspace_id, user, db)


def require_workspace_member_csrf(
    workspace_id: str,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> WorkspaceContext:
    """FastAPI dependency requiring workspace membership + valid CSRF token."""
    return resolve_workspace_context(workspace_id, user, db)


def require_workspace_admin(
    ctx: WorkspaceContext = Depends(require_workspace_member),
) -> WorkspaceContext:
    """FastAPI dependency requiring admin role in the workspace."""
    if not ctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required for this action.",
        )
    return ctx


def require_workspace_admin_csrf(
    ctx: WorkspaceContext = Depends(require_workspace_member_csrf),
) -> WorkspaceContext:
    """FastAPI dependency requiring admin role + valid CSRF token."""
    if not ctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required for this action.",
        )
    return ctx


def ensure_task_write_allowed(ctx: WorkspaceContext, task_assignee_id: str | None, task_created_by: str) -> None:
    """Admins can edit/move any task; members only tasks assigned to or created by them."""
    if ctx.is_admin:
        return
    if task_assignee_id == ctx.user.id or task_created_by == ctx.user.id:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Members can only edit or move tasks assigned to or created by them.",
    )
