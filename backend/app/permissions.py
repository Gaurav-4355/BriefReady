"""Central RBAC permission layer for every workspace, project, task, and metrics endpoint."""

from dataclasses import dataclass

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_csrf
from app.db import get_db
from app.db_models import Membership, Project, User, Workspace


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


@dataclass(frozen=True)
class ProjectContext:
    """Resolved authenticated workspace context plus target project."""

    workspace_ctx: WorkspaceContext
    project: Project

    @property
    def user(self) -> User:
        return self.workspace_ctx.user

    @property
    def workspace(self) -> Workspace:
        return self.workspace_ctx.workspace

    @property
    def membership(self) -> Membership:
        return self.workspace_ctx.membership

    @property
    def is_admin(self) -> bool:
        return self.workspace_ctx.is_admin


def resolve_project_context(project_id: str, user: User, db: Session) -> ProjectContext:
    """Load project and verify user belongs to its parent workspace."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    ws_ctx = resolve_workspace_context(project.workspace_id, user, db)
    return ProjectContext(workspace_ctx=ws_ctx, project=project)


def require_project_member(
    project_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectContext:
    """FastAPI dependency requiring workspace membership for a project."""
    return resolve_project_context(project_id, user, db)


def require_project_member_csrf(
    project_id: str,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> ProjectContext:
    """FastAPI dependency requiring workspace membership + valid CSRF token for a project."""
    return resolve_project_context(project_id, user, db)


def require_project_admin_csrf(
    pctx: ProjectContext = Depends(require_project_member_csrf),
) -> ProjectContext:
    """FastAPI dependency requiring admin role + valid CSRF token for a project."""
    if not pctx.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required for this action.",
        )
    return pctx
