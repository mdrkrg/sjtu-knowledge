import type { Grant } from "@sjtu-knowledge/provisioning-core";

const MAX_TENANT_NAME_LENGTH = 80;
const MAX_KNOWLEDGE_BASE_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;
const ELLIPSIS = "…";

function normalize(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Truncate to the app's limits, which count UTF-16 code units (`z.string().max`).
 * Iterating code points keeps an astral character from being split in half.
 */
function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  let kept = "";
  for (const character of value) {
    if (kept.length + character.length > maxLength - 1) break;
    kept += character;
  }
  return `${kept}${ELLIPSIS}`;
}

/** Display labels for newly created resources; never used for lookup. */
export function courseLabels(
  grant: Pick<Grant, "courseId" | "courseName" | "courseCode" | "termName" | "sisCourseId">,
) {
  const courseCode = normalize(grant.courseCode);
  const displayName = normalize(grant.courseName) || courseCode || `Canvas 课程 ${grant.courseId}`;
  const sisCourseId = normalize(grant.sisCourseId);
  // Use the complete SIS ID only if it leaves room for the name and a space.
  const suffix =
    sisCourseId && sisCourseId.length < MAX_TENANT_NAME_LENGTH - 1
      ? ` ${sisCourseId}`
      : `（Canvas #${grant.courseId}）`;

  const parts: string[] = [];
  if (sisCourseId !== "") parts.push(`SIS 课程 ID ${sisCourseId}`);
  parts.push(`Canvas 课程 #${grant.courseId}`);
  if (courseCode) parts.push(`课程代码 ${courseCode}`);
  const termName = normalize(grant.termName);
  if (termName) parts.push(`学期 ${termName}`);

  return {
    tenantName: `${truncate(displayName, MAX_TENANT_NAME_LENGTH - suffix.length)}${suffix}`,
    knowledgeBaseName: truncate(displayName, MAX_KNOWLEDGE_BASE_NAME_LENGTH),
    description: truncate(parts.join(" · "), MAX_DESCRIPTION_LENGTH),
  };
}
