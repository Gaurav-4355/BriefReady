"""Pydantic v2 models for BriefReady API requests, responses, and LLM proposals."""

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _sanitize_text(value: str) -> str:
    """Strip unsafe ASCII control characters while preserving newlines and tabs."""
    return _CONTROL_CHARS_RE.sub("", value)

Label = Literal["Confirmed", "Unclear", "Missing"]
Category = Literal[
    "deliverable",
    "feature",
    "constraint",
    "date",
    "responsibility",
    "style",
    "content",
    "budget",
    "done_definition",
    "other",
]
Source = Literal["request", "client_answer", "user_confirmed"]


class Point(BaseModel):
    """A single extracted requirement, ambiguity, or missing decision."""

    id: str = Field(..., min_length=1)
    label: Label
    category: Category = "other"
    point: str = Field(..., min_length=1)
    quote: str | None = None
    source: Source = "request"
    note: str = ""
    unverified: bool = False
    needs_human_review: bool = False
    review_reasons: list[str] = Field(default_factory=list)
    why_label: str = ""


class DowngradedItem(BaseModel):
    """Details of a single point downgraded during deterministic verification."""

    point_id: str
    point: str
    original_label: Label
    reason: str


class VerificationReport(BaseModel):
    """Deterministic verification counters produced by verify.py."""

    quotes_checked: int = 0
    quotes_verified: int = 0
    downgraded_to_missing: int = 0
    facts_rejected: int = 0
    downgraded_items: list[DowngradedItem] = Field(default_factory=list)


class ReadinessScore(BaseModel):
    """Deterministic 0-100 brief readiness score and transparent formula."""

    score: int = Field(..., ge=0, le=100)
    status: Literal["Ready to start", "Ask the client first"]
    formula: str
    breakdown: list[dict[str, str | int]] = Field(default_factory=list)


class ChangeLogEntry(BaseModel):
    """Before/after status transition detected during multi-round re-check."""

    category: Category
    field_label: str
    before_label: Label
    after_label: Label
    point: str
    client_quote: str | None = None
    summary: str


class VagueTerm(BaseModel):
    """A subjective or ambiguous phrase detected in the request."""

    term: str = Field(..., min_length=1)
    quote: str = Field(..., min_length=1)
    why: str = Field(..., min_length=1)


class Question(BaseModel):
    """A prioritised clarification question linked to an Unclear or Missing point."""

    id: str = Field(..., min_length=1)
    priority: Literal[1, 2, 3]
    point_id: str = Field(..., min_length=1)
    text: str = Field(..., min_length=1)
    choices: list[str] = Field(default_factory=list)


class BriefField(BaseModel):
    """A single field in the structured project brief."""

    field: str
    value: str
    from_point_id: str | None = None
    quote: str | None = None


class ChecklistItem(BaseModel):
    """A deliverable or feature item in the project checklist."""

    id: str
    text: str
    done: bool = False


class LLMProposal(BaseModel):
    """Schema expected from the LLM adapter JSON output."""

    points: list[Point] = Field(default_factory=list)
    vague_terms: list[VagueTerm] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)


class AnalyzeRequest(BaseModel):
    """Request payload for POST /api/analyze."""

    request_text: str = Field(..., min_length=5, max_length=6000)

    @field_validator("request_text")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = _sanitize_text(value)
        if len(cleaned.strip()) < 5 or len(re.findall(r"\w", cleaned)) < 3:
            raise ValueError("Request text must contain at least 5 characters and meaningful words.")
        return cleaned


class RecheckRequest(BaseModel):
    """Request payload for POST /api/recheck."""

    request_text: str = Field(..., min_length=5, max_length=6000)
    client_answers_text: str = Field(..., min_length=1, max_length=6000)
    previous_points: list[Point] = Field(default_factory=list)

    @field_validator("request_text")
    @classmethod
    def validate_request_non_blank(cls, value: str) -> str:
        cleaned = _sanitize_text(value)
        if len(cleaned.strip()) < 5 or len(re.findall(r"\w", cleaned)) < 3:
            raise ValueError("Request text must contain at least 5 characters and meaningful words.")
        return cleaned

    @field_validator("client_answers_text")
    @classmethod
    def validate_answers_non_blank(cls, value: str) -> str:
        cleaned = _sanitize_text(value)
        if not cleaned.strip():
            raise ValueError("Client answers text cannot be empty.")
        return cleaned


class AnalyzeResponse(BaseModel):
    """Response payload for /api/analyze and /api/recheck."""

    points: list[Point] = Field(default_factory=list)
    vague_terms: list[VagueTerm] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    brief: list[BriefField] = Field(default_factory=list)
    checklist: list[ChecklistItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    verification_report: VerificationReport | None = None
    readiness: ReadinessScore | None = None
    change_log: list[ChangeLogEntry] = Field(default_factory=list)
    resolved_count: int = 0
    open_count: int = 0
    demo_mode: bool = False
    features: dict[str, bool] = Field(default_factory=dict)


ScopeClassification = Literal[
    "Already in scope",
    "New / not in the confirmed brief",
    "Conflicts with a confirmed item",
    "Needs discussion",
]


class ScopeItem(BaseModel):
    """A single requested change evaluated against the confirmed brief."""

    id: str = Field(..., min_length=1)
    item: str = Field(..., min_length=1)
    classification: ScopeClassification
    new_quote: str | None = None
    brief_quote: str | None = None
    brief_field: str | None = None
    reason: str = ""


class ScopeCheckProposal(BaseModel):
    """Schema expected from LLM for change-request scope analysis."""

    items: list[ScopeItem] = Field(default_factory=list)


class ScopeCheckRequest(BaseModel):
    """Request payload for POST /api/scope-check."""

    change_request_text: str = Field(..., min_length=5, max_length=6000)
    request_text: str = Field(..., min_length=5, max_length=6000)
    client_answers_text: str = Field(default="", max_length=6000)
    confirmed_brief: list[BriefField] = Field(default_factory=list)

    @field_validator("change_request_text", "request_text")
    @classmethod
    def validate_meaningful(cls, value: str) -> str:
        cleaned = _sanitize_text(value)
        if len(cleaned.strip()) < 5 or len(re.findall(r"\w", cleaned)) < 3:
            raise ValueError("Text must contain at least 5 characters and meaningful words.")
        return cleaned

    @field_validator("client_answers_text")
    @classmethod
    def sanitize_answers(cls, value: str) -> str:
        return _sanitize_text(value)


class ScopeCheckResponse(BaseModel):
    """Response payload for POST /api/scope-check."""

    items: list[ScopeItem] = Field(default_factory=list)
    reply_draft: str = ""
    warnings: list[str] = Field(default_factory=list)
    demo_mode: bool = False
