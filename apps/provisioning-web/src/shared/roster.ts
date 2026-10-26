import type { RosterSyncStatus } from "@sjtu-knowledge/provisioning-core";

export type RosterMemberStatus = "active" | "left";

export interface RosterMemberSummary {
  email: string | null;
  sisId: string;
  status: RosterMemberStatus;
}

export interface RosterSnapshotResponse {
  courseId: number;
  /** Course identity from the provisioning record; null when no grant exists. */
  course: { name: string; code: string } | null;
  activeCount: number;
  leftCount: number;
  lastSuccessfulSyncAt: string | null;
  latestSyncStatus: RosterSyncStatus | null;
  /** Internal diagnostic for administrators; always null in teacher responses. */
  latestError: string | null;
  members: RosterMemberSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export interface RosterSnapshotQuery {
  status: RosterMemberStatus;
  search: string;
  page: number;
  pageSize: number;
}
