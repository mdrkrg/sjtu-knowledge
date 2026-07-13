import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi.testclient import TestClient
from main import app

client = TestClient(app)


def test_document_response_preserves_stable_ordered_sections():
    response = client.get("/api/documents/zookeeper")

    assert response.status_code == 200
    document = response.json()
    ids = [section["id"] for section in document["sections"]]
    assert ids.index("zookeeper-abstract") < ids.index("zookeeper-1-introduction")
    abstract = next(section for section in document["sections"] if section["id"] == "zookeeper-abstract")
    assert abstract["markdown"].startswith("## Abstract")
    assert "service for coordinating processes" in abstract["markdown"]


def test_unknown_document_has_exact_error_detail():
    response = client.get("/api/documents/missing")

    assert response.status_code == 404
    assert response.json() == {"detail": "Unknown document: missing"}


def test_chat_validates_shape_and_returns_resolvable_evidence():
    assert client.post("/api/chat", json={"message": "", "document_ids": ["zookeeper"]}).status_code == 422
    assert client.post("/api/chat", json={"message": "What is ZooKeeper?", "document_ids": []}).status_code == 422

    response = client.post(
        "/api/chat",
        json={"message": "What is ZooKeeper?", "document_ids": ["zookeeper"]},
    )

    assert response.status_code == 200
    answer = response.json()
    assert any(part["type"] == "text" for part in answer["parts"])
    claims = [part for part in answer["parts"] if part["type"] == "claim"]
    assert len(claims) >= 2
    references = {reference["id"]: reference for reference in answer["references"]}
    sections = {section["id"] for section in client.get("/api/documents/zookeeper").json()["sections"]}
    for claim in claims:
        for reference_id in claim["reference_ids"]:
            assert reference_id in references
            assert references[reference_id]["section_id"] in sections
            evidence = references[reference_id]["evidence"]
            section = next(
                section
                for section in client.get("/api/documents/zookeeper").json()["sections"]
                if section["id"] == references[reference_id]["section_id"]
            )
            assert section["markdown"][evidence["start"] : evidence["end"]] == evidence["text"]
            assert evidence["text"] != claim["text"]

    missing = client.post(
        "/api/chat",
        json={"message": "What is ZooKeeper?", "document_ids": ["missing"]},
    )
    assert missing.status_code == 404
    assert missing.json() == {"detail": "Unknown document: missing"}
