/** JSON-compatible primitive value. */
export type JsonPrimitive = string | number | boolean | null;
/** Recursively JSON-compatible value. */
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
/** JSON object used by extensible WeKnora configuration and metadata fields. */
export interface JsonObject {
  [key: string]: JsonValue;
}

/** Standard page-based request parameters. */
export interface PageRequest {
  page?: number;
  pageSize?: number;
}

/** Normalized SDK pagination result. */
export interface Page<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Common asynchronous copy or move task progress fields. */
export interface TaskProgress {
  task_id: string;
  status: "pending" | "processing" | "completed" | "failed" | string;
  progress: number;
  total: number;
  processed: number;
  message: string;
  error?: string;
  created_at?: number;
  updated_at?: number;
}
