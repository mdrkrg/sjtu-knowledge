from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re

FIXTURE_PATH = Path(__file__).parent / "example" / "MinerU_markdown_zookeeper_2075550434460278784.md"

HEADING_IDS = {
    "ZooKeeper: Wait-free coordination for Internet-scale systems": "zookeeper-title",
    "Abstract": "zookeeper-abstract",
    "1 Introduction": "zookeeper-1-introduction",
    "2 The ZooKeeper service": "zookeeper-2-the-zookeeper-service",
    "2.1 Service overview": "zookeeper-2-1-service-overview",
    "2.2 Client API": "zookeeper-2-2-client-api",
    "2.3 ZooKeeper guarantees": "zookeeper-2-3-zookeeper-guarantees",
    "2.4 Examples of primitives": "zookeeper-2-4-examples-of-primitives",
    "3 ZooKeeper Applications": "zookeeper-3-zookeeper-applications",
    "4 ZooKeeper Implementation": "zookeeper-4-zookeeper-implementation",
    "4.1 Request Processor": "zookeeper-4-1-request-processor",
    "4.2 Atomic Broadcast": "zookeeper-4-2-atomic-broadcast",
    "4.3 Replicated Database": "zookeeper-4-3-replicated-database",
    "4.4 Client-Server Interactions": "zookeeper-4-4-client-server-interactions",
    "5 Evaluation": "zookeeper-5-evaluation",
    "5.1 Throughput": "zookeeper-5-1-throughput",
    "5.2 Latency of requests": "zookeeper-5-2-latency-of-requests",
    "5.3 Performance of barriers": "zookeeper-5-3-performance-of-barriers",
    "6 Related work": "zookeeper-6-related-work",
    "7 Conclusions": "zookeeper-7-conclusions",
    "Acknowledgements": "zookeeper-acknowledgements",
    "References": "zookeeper-references",
}
HEADING_PATTERN = re.compile(r"^(#{1,6})\s+(.+?)\s*$", re.MULTILINE)


@dataclass(frozen=True)
class FixtureSection:
    id: str
    heading: str
    level: int
    markdown: str


def load_sections() -> tuple[FixtureSection, ...]:
    markdown = FIXTURE_PATH.read_text(encoding="utf-8")
    matches = list(HEADING_PATTERN.finditer(markdown))
    sections: list[FixtureSection] = []
    for index, match in enumerate(matches):
        heading = match.group(2)
        section_id = HEADING_IDS.get(heading)
        if section_id is None:
            raise RuntimeError(f"Missing stable section ID for heading: {heading}")
        end = matches[index + 1].start() if index + 1 < len(matches) else len(markdown)
        sections.append(
            FixtureSection(
                id=section_id,
                heading=heading,
                level=len(match.group(1)),
                markdown=markdown[match.start() : end],
            )
        )
    return tuple(sections)


ZK_SECTIONS = load_sections()
