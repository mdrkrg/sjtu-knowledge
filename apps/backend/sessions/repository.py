from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, Index, String, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
from sqlalchemy.types import JSON


class Base(DeclarativeBase):
    pass


class ChatSessionRecord(Base):
    __tablename__ = "chat_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(80), nullable=False)
    workflow_id: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    messages: Mapped[list[ChatMessageRecord]] = relationship(
        back_populates="session", cascade="all, delete-orphan", passive_deletes=True
    )


class ChatMessageRecord(Base):
    __tablename__ = "chat_messages"
    __table_args__ = (Index("ix_chat_messages_session_created", "session_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    session_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    parts_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
    references_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    session: Mapped[ChatSessionRecord] = relationship(back_populates="messages")


def now() -> datetime:
    return datetime.now(UTC)


class SessionRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_sessions(self) -> list[tuple[ChatSessionRecord, int]]:
        result = await self.db.execute(
            select(ChatSessionRecord, func.count(ChatMessageRecord.id))
            .outerjoin(ChatMessageRecord)
            .group_by(ChatSessionRecord.id)
            .order_by(ChatSessionRecord.updated_at.desc())
        )
        return list(result.tuples())

    async def get_session(self, session_id: UUID | str) -> ChatSessionRecord | None:
        return await self.db.get(ChatSessionRecord, str(session_id))

    async def messages(self, session_id: UUID | str, limit: int | None = None) -> list[ChatMessageRecord]:
        statement = select(ChatMessageRecord).where(ChatMessageRecord.session_id == str(session_id))
        if limit is not None:
            newest = statement.order_by(ChatMessageRecord.created_at.desc()).limit(limit)
            result = await self.db.execute(newest)
            return list(reversed(result.scalars().all()))
        result = await self.db.execute(statement.order_by(ChatMessageRecord.created_at.asc()))
        return list(result.scalars())

    async def create_session(self, title: str, workflow_id: str) -> ChatSessionRecord:
        timestamp = now()
        record = ChatSessionRecord(
            id=str(uuid4()), title=title, workflow_id=workflow_id, created_at=timestamp, updated_at=timestamp
        )
        self.db.add(record)
        await self.db.commit()
        return record

    async def rename(self, record: ChatSessionRecord, title: str) -> ChatSessionRecord:
        record.title = title
        record.updated_at = now()
        await self.db.commit()
        return record

    async def delete(self, record: ChatSessionRecord) -> None:
        await self.db.delete(record)
        await self.db.commit()

    async def add_message(
        self, session_id: UUID | str, role: str, parts: list[dict], references: list[dict]
    ) -> ChatMessageRecord:
        timestamp = now()
        record = ChatMessageRecord(
            id=str(uuid4()),
            session_id=str(session_id),
            role=role,
            parts_json=parts,
            references_json=references,
            created_at=timestamp,
        )
        self.db.add(record)
        session = await self.get_session(session_id)
        if session is not None:
            session.updated_at = timestamp
        await self.db.commit()
        return record
