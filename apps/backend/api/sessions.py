from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

from api.documents import get_document
from chat.service import ChatService
from fastapi import APIRouter, Depends, Request, Response
from schemas import ChatRequest, SessionCreate, SessionDetail, SessionSummary, SessionUpdate
from sessions.service import SessionService, not_found
from settings import Settings
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sse_starlette.sse import EventSourceResponse, ServerSentEvent

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


def get_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    return request.app.state.session_factory


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


async def db_session(request: Request) -> AsyncIterator[AsyncSession]:
    factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    async with factory() as session:
        yield session


DatabaseSession = Annotated[AsyncSession, Depends(db_session)]
AppSettings = Annotated[Settings, Depends(get_app_settings)]


@router.get("", response_model=list[SessionSummary])
async def list_sessions(db: DatabaseSession) -> list[SessionSummary]:
    return await SessionService(db).list()


@router.post("", response_model=SessionDetail, status_code=201)
async def create_session(request: SessionCreate, db: DatabaseSession) -> SessionDetail:
    return await SessionService(db).create(request.title, request.workflow_id)


@router.get("/{session_id}", response_model=SessionDetail)
async def get_session(session_id: UUID, db: DatabaseSession) -> SessionDetail:
    return await SessionService(db).get(session_id)


@router.patch("/{session_id}", response_model=SessionSummary)
async def update_session(session_id: UUID, request: SessionUpdate, db: DatabaseSession) -> SessionSummary:
    return await SessionService(db).rename(session_id, request.title)


@router.delete("/{session_id}", status_code=204)
async def delete_session(session_id: UUID, db: DatabaseSession) -> Response:
    await SessionService(db).delete(session_id)
    return Response(status_code=204)


@router.post("/{session_id}/messages")
async def post_message(
    session_id: UUID,
    request: ChatRequest,
    http_request: Request,
    db: DatabaseSession,
    settings: AppSettings,
) -> EventSourceResponse:
    for document_id in request.document_ids:
        get_document(document_id)
    if await SessionService(db).repository.get_session(session_id) is None:
        raise not_found(session_id)
    service = ChatService(db, settings, http_request.app.state.openai_client)

    async def stream() -> AsyncIterator[ServerSentEvent]:
        async for event in service.stream_answer(session_id, request.message, request.document_ids):
            yield ServerSentEvent(event=event.name, data=json.dumps(event.data))

    return EventSourceResponse(
        stream(),
        ping=15,
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
