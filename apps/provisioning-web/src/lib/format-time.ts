const formatter = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});

/**
 * Localized timestamp for portal copy. One formatter keeps the course card,
 * the roster snapshot and the admin diagnostics comparable; an absent or
 * unparseable value reads as "—" instead of rendering an invalid date.
 */
export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatter.format(date);
}
