"""Workspace CRUD, RBAC member management, email-bound invites, and self-declared skill tags."""

import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import get_current_user, hash_token, require_csrf
from app.db import get_db
from app.db_models import AuditLog, Invite, Membership, User, Workspace, utcnow
from app.limiter import limiter
from app.permissions import (
    WorkspaceContext,
    require_workspace_admin,
    require_workspace_admin_csrf,
    require_workspace_member,
    require_workspace_member_csrf,
)

router = APIRouter(prefix="/api", tags=["workspaces"])

Role = Literal["admin", "member"]


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _allowed_creator_emails() -> set[str]:
    raw = os.getenv("ADMIN_EMAILS", "").strip()
    if not raw:
        return set()
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


class WorkspaceCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Workspace name must be at least 2 characters.")
        return cleaned


class WorkspaceRename(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Workspace name must be at least 2 characters.")
        return cleaned


class WorkspaceOut(BaseModel):
    id: str
    name: str
    created_by: str
    my_role: Role
    member_count: int
    is_demo: bool = False


class MemberOut(BaseModel):
    user_id: str
    email: str
    name: str
    avatar_url: str | None = None
    role: Role
    skills: list[str] = Field(default_factory=list)
    joined_at: datetime


class RoleUpdateRequest(BaseModel):
    role: Role


class InviteCreateRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    role: Role = "member"

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Valid email address required.")
        return cleaned


class InviteOut(BaseModel):
    id: str
    workspace_id: str
    email: str
    role: Role
    expires_at: datetime
    accepted_at: datetime | None = None
    invite_token: str | None = None


class InviteAcceptRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=256)


class SkillsUpdateRequest(BaseModel):
    skills: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("skills")
    @classmethod
    def clean_skills(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in values:
            tag = raw.strip()[:40]
            if tag and tag.lower() not in seen:
                seen.add(tag.lower())
                cleaned.append(tag)
        return cleaned


def _admin_count(db: Session, workspace_id: str) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.workspace_id == workspace_id, Membership.role == "admin")
        )
        or 0
    )


@router.get("/workspaces", response_model=list[WorkspaceOut])
def list_workspaces(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[WorkspaceOut]:
    """List workspaces the signed-in user belongs to."""
    rows = db.execute(
        select(Workspace, Membership.role)
        .join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == user.id)
        .order_by(Workspace.created_at.asc())
    ).all()

    out: list[WorkspaceOut] = []
    for ws, role in rows:
        count = int(
            db.scalar(
                select(func.count())
                .select_from(Membership)
                .where(Membership.workspace_id == ws.id)
            )
            or 0
        )
        out.append(
            WorkspaceOut(
                id=ws.id,
                name=ws.name,
                created_by=ws.created_by,
                my_role=role,  # type: ignore[arg-type]
                member_count=count,
                is_demo=bool(ws.is_demo),
            )
        )
    return out


@router.post("/workspaces", response_model=WorkspaceOut, status_code=status.HTTP_201_CREATED)
@limiter.limit("20/minute")
def create_workspace(
    request: Request,
    payload: WorkspaceCreate,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> WorkspaceOut:
    """Create a workspace and assign the creator as admin."""
    allowed = _allowed_creator_emails()
    if allowed and user.email.lower() not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only users in ADMIN_EMAILS may create new workspaces.",
        )

    ws = Workspace(name=payload.name, created_by=user.id, is_demo=False)
    db.add(ws)
    db.commit()
    db.refresh(ws)

    db.add(Membership(user_id=user.id, workspace_id=ws.id, role="admin"))
    db.commit()

    return WorkspaceOut(
        id=ws.id,
        name=ws.name,
        created_by=ws.created_by,
        my_role="admin",
        member_count=1,
        is_demo=False,
    )


@router.patch("/workspaces/{workspace_id}", response_model=WorkspaceOut)
def rename_workspace(
    payload: WorkspaceRename,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> WorkspaceOut:
    """Rename a workspace (admin only)."""
    ctx.workspace.name = payload.name
    db.commit()
    db.refresh(ctx.workspace)
    count = int(
        db.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.workspace_id == ctx.workspace.id)
        )
        or 0
    )
    return WorkspaceOut(
        id=ctx.workspace.id,
        name=ctx.workspace.name,
        created_by=ctx.workspace.created_by,
        my_role="admin",
        member_count=count,
        is_demo=bool(ctx.workspace.is_demo),
    )


@router.delete("/workspaces/{workspace_id}")
@limiter.limit("30/minute")
def delete_workspace(
    request: Request,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete a workspace and its members/invites (admin only)."""
    db.add(
        AuditLog(
            workspace_id=ctx.workspace.id,
            actor_user_id=ctx.user.id,
            action="workspace.deleted",
            target_id=ctx.workspace.id,
            metadata_json={"name": ctx.workspace.name},
        )
    )
    db.delete(ctx.workspace)
    db.commit()
    return {"status": "deleted"}


@router.get("/workspaces/{workspace_id}/members", response_model=list[MemberOut])
def list_members(
    ctx: WorkspaceContext = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> list[MemberOut]:
    """List all members of a workspace (any member)."""
    rows = db.execute(
        select(User, Membership)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.workspace_id == ctx.workspace.id)
        .order_by(Membership.created_at.asc())
    ).all()

    return [
        MemberOut(
            user_id=u.id,
            email=u.email,
            name=u.name,
            avatar_url=u.avatar_url,
            role=m.role,  # type: ignore[arg-type]
            skills=list(u.skills or []),
            joined_at=m.created_at,
        )
        for u, m in rows
    ]


@router.patch("/workspaces/{workspace_id}/members/{member_user_id}", response_model=MemberOut)
def change_member_role(
    member_user_id: str,
    payload: RoleUpdateRequest,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> MemberOut:
    """Promote or demote a member (admin only; cannot demote the last admin)."""
    target_membership = db.scalar(
        select(Membership).where(
            Membership.workspace_id == ctx.workspace.id,
            Membership.user_id == member_user_id,
        )
    )
    if target_membership is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    if target_membership.role == "admin" and payload.role != "admin":
        if _admin_count(db, ctx.workspace.id) <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot demote the last admin of a workspace.",
            )

    old_role = target_membership.role
    target_membership.role = payload.role
    db.add(
        AuditLog(
            workspace_id=ctx.workspace.id,
            actor_user_id=ctx.user.id,
            action="member.role_changed",
            target_id=member_user_id,
            metadata_json={"old_role": old_role, "new_role": payload.role},
        )
    )
    db.commit()
    db.refresh(target_membership)

    target_user = db.get(User, member_user_id)
    assert target_user is not None
    return MemberOut(
        user_id=target_user.id,
        email=target_user.email,
        name=target_user.name,
        avatar_url=target_user.avatar_url,
        role=target_membership.role,  # type: ignore[arg-type]
        skills=list(target_user.skills or []),
        joined_at=target_membership.created_at,
    )


@router.delete("/workspaces/{workspace_id}/members/{member_user_id}")
def remove_member(
    member_user_id: str,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Remove a member from a workspace (admin only; cannot remove the last admin)."""
    target_membership = db.scalar(
        select(Membership).where(
            Membership.workspace_id == ctx.workspace.id,
            Membership.user_id == member_user_id,
        )
    )
    if target_membership is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    if target_membership.role == "admin" and _admin_count(db, ctx.workspace.id) <= 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot remove the last admin of a workspace.",
        )

    db.add(
        AuditLog(
            workspace_id=ctx.workspace.id,
            actor_user_id=ctx.user.id,
            action="member.removed",
            target_id=member_user_id,
            metadata_json={"removed_role": target_membership.role},
        )
    )
    db.delete(target_membership)
    db.commit()
    return {"status": "removed"}


@router.post("/workspaces/{workspace_id}/leave")
def leave_workspace(
    ctx: WorkspaceContext = Depends(require_workspace_member_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Leave a workspace (the last admin cannot leave)."""
    if ctx.is_admin and _admin_count(db, ctx.workspace.id) <= 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The last admin cannot leave the workspace. Promote another admin or delete the workspace.",
        )
    db.delete(ctx.membership)
    db.commit()
    return {"status": "left"}


@router.get("/workspaces/{workspace_id}/invites", response_model=list[InviteOut])
def list_invites(
    ctx: WorkspaceContext = Depends(require_workspace_admin),
    db: Session = Depends(get_db),
) -> list[InviteOut]:
    """List workspace invites (admin only; tokens are hashed in DB and not re-exposed)."""
    invites = db.scalars(
        select(Invite)
        .where(Invite.workspace_id == ctx.workspace.id)
        .order_by(Invite.created_at.desc())
    ).all()
    return [
        InviteOut(
            id=inv.id,
            workspace_id=inv.workspace_id,
            email=inv.email,
            role=inv.role,  # type: ignore[arg-type]
            expires_at=inv.expires_at,
            accepted_at=inv.accepted_at,
            invite_token=None,
        )
        for inv in invites
    ]


@router.post("/workspaces/{workspace_id}/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED)
@limiter.limit("20/minute")
def create_invite(
    request: Request,
    payload: InviteCreateRequest,
    ctx: WorkspaceContext = Depends(require_workspace_admin_csrf),
    db: Session = Depends(get_db),
) -> InviteOut:
    """Create an email-bound, single-use 7-day invite link (admin only)."""
    raw_token = secrets.token_urlsafe(32)
    invite = Invite(
        workspace_id=ctx.workspace.id,
        email=payload.email,
        role=payload.role,
        token_hash=hash_token(raw_token),
        expires_at=utcnow() + timedelta(days=7),
        accepted_at=None,
        created_by=ctx.user.id,
    )
    db.add(invite)
    db.flush()
    db.add(
        AuditLog(
            workspace_id=ctx.workspace.id,
            actor_user_id=ctx.user.id,
            action="invite.created",
            target_id=invite.id,
            metadata_json={"email_domain": payload.email.split("@")[-1], "role": payload.role},
        )
    )
    db.commit()
    db.refresh(invite)

    return InviteOut(
        id=invite.id,
        workspace_id=invite.workspace_id,
        email=invite.email,
        role=invite.role,  # type: ignore[arg-type]
        expires_at=invite.expires_at,
        accepted_at=invite.accepted_at,
        invite_token=raw_token,
    )


@router.post("/invites/accept", response_model=WorkspaceOut)
def accept_invite(
    payload: InviteAcceptRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> WorkspaceOut:
    """Accept a single-use, email-bound workspace invite."""
    invite = db.scalar(select(Invite).where(Invite.token_hash == hash_token(payload.token)))
    if invite is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")

    if invite.accepted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This invite has already been used.",
        )

    if _as_utc(invite.expires_at) <= utcnow():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This invite has expired.",
        )

    if user.email.strip().lower() != invite.email.strip().lower():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You must sign in with the exact email address on the invite.",
        )

    existing = db.scalar(
        select(Membership).where(
            Membership.workspace_id == invite.workspace_id,
            Membership.user_id == user.id,
        )
    )
    if existing is None:
        db.add(
            Membership(
                user_id=user.id,
                workspace_id=invite.workspace_id,
                role=invite.role,
            )
        )
    else:
        existing.role = invite.role

    invite.accepted_at = utcnow()
    db.add(
        AuditLog(
            workspace_id=invite.workspace_id,
            actor_user_id=user.id,
            action="invite.accepted",
            target_id=invite.id,
            metadata_json={"role": invite.role},
        )
    )
    db.commit()

    ws = db.get(Workspace, invite.workspace_id)
    assert ws is not None
    count = int(
        db.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.workspace_id == ws.id)
        )
        or 0
    )
    return WorkspaceOut(
        id=ws.id,
        name=ws.name,
        created_by=ws.created_by,
        my_role=invite.role,  # type: ignore[arg-type]
        member_count=count,
        is_demo=bool(ws.is_demo),
    )


@router.patch("/users/me/skills")
def update_my_skills(
    payload: SkillsUpdateRequest,
    user: User = Depends(get_current_user),
    _csrf=Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, list[str]]:
    """Save self-declared skill tags for the signed-in user (never inferred)."""
    user.skills = payload.skills
    db.commit()
    db.refresh(user)
    return {"skills": list(user.skills or [])}
