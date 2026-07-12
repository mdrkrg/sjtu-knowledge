from __future__ import annotations

from typing import Annotated, Literal

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from mock_document import ZK_SECTIONS
from pydantic import BaseModel, Field


class DocumentSection(BaseModel):
    id: str
    heading: str
    level: int
    markdown: str


class DocumentResponse(BaseModel):
    id: str
    name: str
    sections: list[DocumentSection]


class ChatRequest(BaseModel):
    message: Annotated[str, Field(min_length=1)]
    document_ids: Annotated[list[str], Field(min_length=1)]


class SourceReference(BaseModel):
    id: str
    ordinal: int
    document_id: str
    section_id: str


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


app = FastAPI(title="SJTU Knowledge Mock API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ZK_DOCUMENT = DocumentResponse(
    id="zookeeper",
    name="ZooKeeper: Wait-free coordination for Internet-scale systems",
    sections=[DocumentSection(**section.__dict__) for section in ZK_SECTIONS],
)


def get_document(document_id: str) -> DocumentResponse:
    if document_id == ZK_DOCUMENT.id:
        return ZK_DOCUMENT
    raise HTTPException(status_code=404, detail=f"Unknown document: {document_id}")


@app.get("/api/documents/{document_id}", response_model=DocumentResponse)
def fetch_document(document_id: str) -> DocumentResponse:
    return get_document(document_id)


@app.post("/api/chat", response_model=ChatResponse)
def post_chat(request: ChatRequest) -> ChatResponse:
    for document_id in request.document_ids:
        get_document(document_id)

    document_id = request.document_ids[0]
    references = [
        SourceReference(
            id="zookeeper-reference-1",
            ordinal=1,
            document_id=document_id,
            section_id="zookeeper-abstract",
        ),
        SourceReference(
            id="zookeeper-reference-2",
            ordinal=2,
            document_id=document_id,
            section_id="zookeeper-1-introduction",
        ),
    ]
    return ChatResponse(
        id="zookeeper-answer-1",
        role="assistant",
        parts=[
            TextAnswerPart(
                type="text",
                text="ZooKeeper is described in the supplied paper as a coordination service. ",
            ),
            ClaimAnswerPart(
                type="claim",
                text="It provides a simple, high-performance kernel for"
                "building coordination primitives in distributed applications.",
                reference_ids=["zookeeper-reference-1"],
            ),
            TextAnswerPart(type="text", text=" "),
            ClaimAnswerPart(
                type="claim",
                text="The introduction identifies configuration, group membership,"
                "leader election, and locks as common coordination needs.",
                reference_ids=["zookeeper-reference-2"],
            ),
        ],
        references=references,
    )


def main() -> None:
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)


if __name__ == "__main__":
    main()
