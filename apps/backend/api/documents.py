from __future__ import annotations

from fastapi import APIRouter, HTTPException
from mock_document import ZK_SECTIONS
from schemas import DocumentResponse, DocumentSection

router = APIRouter(prefix="/api/documents", tags=["documents"])

ZK_DOCUMENT = DocumentResponse(
    id="zookeeper",
    name="ZooKeeper: Wait-free coordination for Internet-scale systems",
    sections=[DocumentSection(**section.__dict__) for section in ZK_SECTIONS],
)


def get_document(document_id: str) -> DocumentResponse:
    if document_id == ZK_DOCUMENT.id:
        return ZK_DOCUMENT
    raise HTTPException(status_code=404, detail=f"Unknown document: {document_id}")


@router.get("/{document_id}", response_model=DocumentResponse)
def fetch_document(document_id: str) -> DocumentResponse:
    return get_document(document_id)
