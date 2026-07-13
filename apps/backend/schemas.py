from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints


class DocumentSection(BaseModel):
    id: str
    heading: str
    level: int
    markdown: str


class DocumentResponse(BaseModel):
    id: str
    name: str
    sections: list[DocumentSection]


class EvidenceSpan(BaseModel):
    start: int
    end: int
    text: str


class SourceReference(BaseModel):
    id: str
    ordinal: int
    document_id: str
    section_id: str
    evidence: EvidenceSpan


class TextAnswerPart(BaseModel):
    type: Literal["text"]
    text: str


class ClaimAnswerPart(BaseModel):
    type: Literal["claim"]
    text: str
    reference_ids: list[str]


AnswerPart = Annotated[TextAnswerPart | ClaimAnswerPart, Field(discriminator="type")]


class ChatResponse(BaseModel):
    id: str
    role: Literal["assistant"]
    parts: list[AnswerPart]
    references: list[SourceReference]


Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class SessionCreate(BaseModel):
    title: Title = "新对话"
    workflow_id: Literal["blank", "quiz", "cheatsheet", "crash-course"] = "blank"


class SessionUpdate(BaseModel):
    title: Title


class ChatMessage(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    parts: list[AnswerPart]
    references: list[SourceReference] = []


class SessionSummary(BaseModel):
    id: UUID
    title: str
    workflow_id: Literal["blank", "quiz", "cheatsheet", "crash-course"]
    created_at: str
    updated_at: str
    message_count: int


class SessionDetail(SessionSummary):
    messages: list[ChatMessage]


class ChatRequest(BaseModel):
    message: Annotated[str, Field(min_length=1)]
    document_ids: Annotated[list[str], Field(min_length=1)]
