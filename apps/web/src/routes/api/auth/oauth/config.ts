import { getOAuthProviderConfig } from "@/server/auth/oauth-provider";
import { apiError } from "../_shared";

const FALLBACK_PROVIDER_NAME = "统一认证";

export async function GET(): Promise<Response> {
  try {
    const config = await getOAuthProviderConfig();
    const rawName = config.provider_display_name?.trim() ?? "";
    const providerDisplayName =
      rawName && [...rawName].length <= 80 ? rawName : FALLBACK_PROVIDER_NAME;
    return Response.json(
      {
        success: true,
        data: { enabled: config.enabled === true, providerDisplayName },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    const response = apiError(
      502,
      "AUTH_PROVIDER_ERROR",
      "Authentication provider unavailable",
      true,
    );
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
