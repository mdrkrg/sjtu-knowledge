from __future__ import annotations

import re
from collections.abc import AsyncIterator
from dataclasses import dataclass
from uuid import UUID, uuid4

from chat.retrieval import MockDocumentRetriever, RetrievedChunk
from openai import AsyncOpenAI
from schemas import ClaimAnswerPart, EvidenceSpan, SourceReference, TextAnswerPart
from sessions.repository import SessionRepository
from settings import Settings
from sqlalchemy.ext.asyncio import AsyncSession

CITATION_PATTERN = re.compile(r'<cite\s+id="([1-9]\d*)"\s*/>')
CITATION_TAG_PATTERN = re.compile(r"</?cite\b[^>]*>")
SENTENCE_PATTERN = re.compile(r'.*?(?:[.!?](?:\s*<cite\s+id="[1-9]\d*"\s*/>)*(?=\s|$)|$)', re.DOTALL)


@dataclass(frozen=True)
class ChatEvent:
    name: str
    data: dict


class ChatService:
    def __init__(self, db: AsyncSession, settings: Settings, client: AsyncOpenAI | None = None):
        self.db = db
        self.repository = SessionRepository(db)
        self.settings = settings
        self.client = client
        self.retriever = MockDocumentRetriever()

    def _provider(self) -> AsyncOpenAI:
        if not self.settings.openai_api_key or not self.settings.openai_model:
            raise ValueError("OPENAI_API_KEY and OPENAI_MODEL must be configured")
        return self.client or AsyncOpenAI(
            api_key=self.settings.openai_api_key.get_secret_value(), base_url=self.settings.openai_base_url
        )

    async def stream_answer(self, session_id: UUID, message: str, document_ids: list[str]) -> AsyncIterator[ChatEvent]:
        session = await self.repository.get_session(session_id)
        if session is None:
            raise LookupError(f"Session not found: {session_id}")
        chunks = self.retriever.retrieve(message, document_ids)
        await self.repository.add_message(session_id, "user", [{"type": "text", "text": message}], [])
        yield ChatEvent("start", {"message_id": str(uuid4())})
        try:
            client = self._provider()
            history = await self.repository.messages(session_id, limit=20)
            context = "\n\n".join(f"[{index}] {chunk.text}" for index, chunk in enumerate(chunks, 1))
            prompt = (
                "Answer only from the supplied context. Every factual statement must end with one "
                'or more exact citation tags such as <cite id="1"/> or <cite id="1"/><cite id="2"/>. '
                "The id is the 1-based context item number. Never invent IDs, emit no other cite tags, "
                "and state when the context is insufficient.\n\nContext:\n" + context
            )
            messages = [{"role": "system", "content": prompt}]
            for item in history:
                text = "".join(part.get("text", "") for part in item.parts_json)
                messages.append({"role": item.role, "content": text})
            stream = await client.chat.completions.create(
                model=self.settings.openai_model, messages=messages, stream=True
            )
            output = ""
            async for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    output += delta
                    yield ChatEvent("delta", {"text": delta})
            parts, references = self._parse_answer(output, chunks)
            assistant = await self.repository.add_message(
                session_id,
                "assistant",
                [part.model_dump() for part in parts],
                [reference.model_dump() for reference in references],
            )
            yield ChatEvent(
                "complete",
                {
                    "id": assistant.id,
                    "role": "assistant",
                    "parts": [part.model_dump() for part in parts],
                    "references": [reference.model_dump() for reference in references],
                },
            )
        except InvalidCitationError as error:
            yield ChatEvent("error", {"code": "invalid_citation", "detail": str(error)})
        except ValueError as error:
            yield ChatEvent("error", {"code": "configuration_error", "detail": str(error)})
        except Exception as error:
            yield ChatEvent("error", {"code": "provider_error", "detail": str(error)})

    def _parse_answer(self, output: str, chunks: list[RetrievedChunk]):
        invalid_tag = next(
            (tag for tag in CITATION_TAG_PATTERN.findall(output) if CITATION_PATTERN.fullmatch(tag) is None),
            None,
        )
        if invalid_tag:
            raise InvalidCitationError(f"Malformed citation tag: {invalid_tag}")
        references: list[SourceReference] = []
        reference_ids: dict[int, str] = {}
        parts: list[TextAnswerPart | ClaimAnswerPart] = []
        for sentence in filter(str.strip, SENTENCE_PATTERN.findall(output)):
            cited = CITATION_PATTERN.findall(sentence)
            clean = CITATION_PATTERN.sub("", sentence).strip()
            if not cited:
                parts.append(TextAnswerPart(type="text", text=sentence))
                continue
            chunk_indexes = [int(value) for value in cited]
            for index in chunk_indexes:
                if index > len(chunks):
                    raise InvalidCitationError(f"Citation id {index} is outside retrieved context")
                if index not in reference_ids:
                    chunk = chunks[index - 1]
                    ref_id = str(uuid4())
                    reference_ids[index] = ref_id
                    references.append(
                        SourceReference(
                            id=ref_id,
                            ordinal=len(references) + 1,
                            document_id=chunk.document_id,
                            section_id=chunk.section_id,
                            evidence=EvidenceSpan(start=chunk.start, end=chunk.end, text=chunk.text),
                        )
                    )
            parts.append(
                ClaimAnswerPart(
                    type="claim", text=clean, reference_ids=[reference_ids[index] for index in chunk_indexes]
                )
            )
        return parts, references


class InvalidCitationError(ValueError):
    pass
