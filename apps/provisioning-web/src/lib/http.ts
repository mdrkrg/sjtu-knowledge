import { appPath } from "./app-path";

export function apiUrl(path: string): string {
  const relativePath = path.replace(/^\/+/, "").replace(/^api\//, "");
  return appPath(`api/${relativePath}`);
}

export function canvasAuthStartUrl(courseId?: number): string {
  const query = courseId === undefined ? "" : `?courseId=${courseId}`;
  return apiUrl(`auth/canvas/start${query}`);
}
