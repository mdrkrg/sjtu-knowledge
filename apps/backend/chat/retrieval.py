from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

from api.documents import get_document
from mock_document import ZK_SECTIONS


@dataclass(frozen=True)
class RetrievedChunk:
    document_id: str
    section_id: str
    text: str
    start: int
    end: int
    score: int


class Retriever(Protocol):
    def retrieve(self, query: str, document_ids: list[str], limit: int = 6) -> list[RetrievedChunk]: ...


class MockDocumentRetriever:
    def retrieve(self, query: str, document_ids: list[str], limit: int = 6) -> list[RetrievedChunk]:
        for document_id in document_ids:
            get_document(document_id)
        tokens = set(re.findall(r"\w+", query.lower()))
        candidates = []
        for section_index, section in enumerate(ZK_SECTIONS):
            if section.id in {"zookeeper-title", "zookeeper-references"}:
                continue
            for match in re.finditer(r"[^.!?]+[.!?](?:\s+|$)|[^.!?]+$", section.markdown, re.DOTALL):
                text = match.group().strip()
                if not text or text.startswith("#"):
                    continue
                start = match.start() + (len(match.group()) - len(match.group().lstrip()))
                score = len(tokens & set(re.findall(r"\w+", text.lower())))
                candidates.append((score, section_index, start, section, text))
        if not any(score for score, *_ in candidates):
            candidates = [
                item for item in candidates if item[3].id in {"zookeeper-abstract", "zookeeper-1-introduction"}
            ]
        candidates.sort(key=lambda item: (-item[0], item[1], item[2]))
        return [
            RetrievedChunk("zookeeper", section.id, text, start, start + len(text), score)
            for score, _, start, section, text in candidates[:limit]
        ]
