from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from schemas import ChatMessage, SessionDetail, SessionSummary
from sessions.repository import ChatMessageRecord, ChatSessionRecord, SessionRepository
from sqlalchemy.ext.asyncio import AsyncSession


def not_found(session_id: UUID | str) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Session not found: {session_id}")


def message_schema(record: ChatMessageRecord) -> ChatMessage:
    return ChatMessage(
        id=record.id,
        role=record.role,
        parts=record.parts_json,
        references=record.references_json,
    )


def summary_schema(record: ChatSessionRecord, message_count: int) -> SessionSummary:
    return SessionSummary(
        id=UUID(record.id),
        title=record.title,
        workflow_id=record.workflow_id,
        created_at=record.created_at.isoformat(),
        updated_at=record.updated_at.isoformat(),
        message_count=message_count,
    )


class SessionService:
    def __init__(self, db: AsyncSession):
        self.repository = SessionRepository(db)

    async def list(self) -> list[SessionSummary]:
        return [summary_schema(record, count) for record, count in await self.repository.list_sessions()]

    async def create(self, title: str, workflow_id: str) -> SessionDetail:
        record = await self.repository.create_session(title, workflow_id)
        return SessionDetail(**summary_schema(record, 0).model_dump(), messages=[])

    async def get(self, session_id: UUID | str) -> SessionDetail:
        record = await self.repository.get_session(session_id)
        if record is None:
            raise not_found(session_id)
        messages = await self.repository.messages(session_id)
        return SessionDetail(
            **summary_schema(record, len(messages)).model_dump(),
            messages=[message_schema(message) for message in messages],
        )

    async def rename(self, session_id: UUID | str, title: str) -> SessionSummary:
        record = await self.repository.get_session(session_id)
        if record is None:
            raise not_found(session_id)
        record = await self.repository.rename(record, title)
        return summary_schema(record, len(await self.repository.messages(session_id)))

    async def delete(self, session_id: UUID | str) -> None:
        record = await self.repository.get_session(session_id)
        if record is None:
            raise not_found(session_id)
        await self.repository.delete(record)
