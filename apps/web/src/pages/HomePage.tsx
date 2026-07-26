import { AuthGate } from "@/features/auth/AuthGate";
import { WorkspacePage } from "@/features/workspace/WorkspacePage";

export function HomePage() {
  return (
    <AuthGate>{(accountActions) => <WorkspacePage accountActions={accountActions} />}</AuthGate>
  );
}
