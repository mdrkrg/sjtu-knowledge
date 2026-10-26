import { joinApiPath } from "@sjtu-knowledge/frontend-utils/app-path";

export function apiUrl(path: string): string {
  return joinApiPath(import.meta.env.BASE_URL, path);
}

export function canvasAuthStartUrl(courseId?: number): string {
  const query = courseId === undefined ? "" : `?courseId=${courseId}`;
  return apiUrl(`auth/canvas/start${query}`);
}
