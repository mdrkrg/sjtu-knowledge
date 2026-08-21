import { z } from "zod";
import type { RosterSnapshotQuery } from "@/shared/roster";

const rosterQuerySchema = z.object({
  status: z.enum(["active", "left"]).default("active"),
  search: z.string().trim().max(200).default(""),
  page: z.coerce.number().int().positive().default(1),
});

export const ROSTER_PAGE_SIZE = 25;

export function parseRosterQuery(request: Request): RosterSnapshotQuery | null {
  const parsed = rosterQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );
  return parsed.success ? { ...parsed.data, pageSize: ROSTER_PAGE_SIZE } : null;
}
