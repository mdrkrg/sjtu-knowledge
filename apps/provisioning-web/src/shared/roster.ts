export type RosterMemberStatus = "active" | "left";

export interface RosterMemberSummary {
  email: string;
  sisId: string | null;
  status: RosterMemberStatus;
}

export interface RosterSnapshotResponse {
  courseId: number;
  activeCount: number;
  leftCount: number;
  lastSuccessfulSyncAt: string | null;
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
