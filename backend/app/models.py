"""Pydantic v2 models for BriefReady API requests, responses, and LLM proposals."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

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
        if len(value.strip()) < 5:
            raise ValueError("Request text must contain at least 5 non-whitespace characters.")
        return value


class RecheckRequest(BaseModel):
    """Request payload for POST /api/recheck."""

    request_text: str = Field(..., min_length=5, max_length=6000)
    client_answers_text: str = Field(..., min_length=1, max_length=6000)
    previous_points: list[Point] = Field(default_factory=list)

    @field_validator("request_text")
    @classmethod
    def validate_request_non_blank(cls, value: str) -> str:
        if len(value.strip()) < 5:
            raise ValueError("Request text must contain at least 5 non-whitespace characters.")
        return value

    @field_validator("client_answers_text")
    @classmethod
    def validate_answers_non_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Client answers text cannot be empty.")
        return value


class AnalyzeResponse(BaseModel):
    """Response payload for /api/analyze and /api/recheck."""

    points: list[Point] = Field(default_factory=list)
    vague_terms: list[VagueTerm] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    brief: list[BriefField] = Field(default_factory=list)
    checklist: list[ChecklistItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
