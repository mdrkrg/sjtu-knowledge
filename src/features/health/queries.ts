import { api } from "@/lib/http";

export interface HealthResponse {
  status: "ok";
  service: string;
}

export function fetchHealth() {
  return api.get("/api/health.json").json<HealthResponse>();
}

export function healthQueryOptions() {
  return {
    queryKey: ["health"],
    queryFn: fetchHealth,
    staleTime: 30_000,
  };
}
