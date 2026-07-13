import asyncio
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from chat.retrieval import RetrievedChunk
from chat.service import ChatService, InvalidCitationError
from main import create_app
from settings import Settings


@pytest.fixture
def app(tmp_path):
    return create_app(Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}"))


async def request(app, method: str, path: str, **kwargs):
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        return await client.request(method, path, **kwargs)


def test_document_response_preserves_stable_ordered_sections(app):
    response = asyncio.run(request(app, "GET", "/api/documents/zookeeper"))
    assert response.status_code == 200
    ids = [section["id"] for section in response.json()["sections"]]
    assert ids.index("zookeeper-abstract") < ids.index("zookeeper-1-introduction")


def test_unknown_document_has_exact_error_detail(app):
    response = asyncio.run(request(app, "GET", "/api/documents/missing"))
    assert response.status_code == 404
    assert response.json() == {"detail": "Unknown document: missing"}


def test_session_crud_and_missing_id(app):
    async def scenario():
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
        ):
            created = await client.post("/api/sessions", json={"title": "A", "workflow_id": "blank"})
            assert created.status_code == 201
            session_id = created.json()["id"]
            renamed = await client.patch(f"/api/sessions/{session_id}", json={"title": "B"})
            assert renamed.json()["title"] == "B"
            assert (await client.delete(f"/api/sessions/{session_id}")).status_code == 204
            missing = await client.get(f"/api/sessions/{session_id}")
            assert missing.status_code == 404
            assert missing.json() == {"detail": f"Session not found: {session_id}"}

    asyncio.run(scenario())


def test_message_stream_reports_configuration_error_after_user_persistence(app):
    async def scenario():
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
        ):
            created = await client.post("/api/sessions", json={})
            session_id = created.json()["id"]
            response = await client.post(
                f"/api/sessions/{session_id}/messages",
                json={"message": "What is ZooKeeper?", "document_ids": ["zookeeper"]},
            )
            assert response.status_code == 200
            assert "event: start" in response.text
            assert "event: error" in response.text
            assert "configuration_error" in response.text
            detail = await client.get(f"/api/sessions/{session_id}")
            assert [message["role"] for message in detail.json()["messages"]] == ["user"]

    asyncio.run(scenario())


def test_retrieval_returns_resolvable_sentence_spans():
    from api.documents import get_document
    from chat.retrieval import MockDocumentRetriever

    chunks = MockDocumentRetriever().retrieve("coordination processes", ["zookeeper"])
    assert chunks
    document = get_document("zookeeper")
    sections = {section.id: section.markdown for section in document.sections}
    for chunk in chunks:
        assert sections[chunk.section_id][chunk.start : chunk.end] == chunk.text
        assert len(chunk.text) < len(sections[chunk.section_id])


def test_citation_parser_preserves_bracketed_content_and_extracts_cite_tags():
    chunks = [
        RetrievedChunk(
            document_id="zookeeper",
            section_id="zookeeper-abstract",
            text="ZooKeeper coordinates systems.",
            start=12,
            end=42,
            score=1,
        )
    ]

    parts, references = ChatService._parse_answer(
        None,
        'The literal text [1] is not a citation. ZooKeeper coordinates systems.<cite id="1"/>',
        chunks,
    )

    assert [part.model_dump() for part in parts] == [
        {"type": "text", "text": "The literal text [1] is not a citation."},
        {
            "type": "claim",
            "text": "ZooKeeper coordinates systems.",
            "reference_ids": [references[0].id],
        },
    ]
    assert references[0].document_id == "zookeeper"


@pytest.mark.parametrize(
    "output",
    ['ZooKeeper coordinates systems.<cite id="0"/>', 'ZooKeeper coordinates systems.<cite id="2"/>'],
)
def test_citation_parser_rejects_invalid_cite_ids(output):
    chunks = [
        RetrievedChunk(
            document_id="zookeeper",
            section_id="zookeeper-abstract",
            text="ZooKeeper coordinates systems.",
            start=12,
            end=42,
            score=1,
        )
    ]

    with pytest.raises(InvalidCitationError):
        ChatService._parse_answer(None, output, chunks)
