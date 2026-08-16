import { z } from "zod";
import { requireCsrf } from "@/server/auth/csrf";
import { appSessionCookie, createAppSession } from "@/server/auth/session";
import {
  createRequestWeKnoraManager,
  loginWeKnora,
  type WeKnoraPrincipal,
} from "@/server/weknora/client";
import { apiError, authRouteError, authSessionResponse } from "./_shared";

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    let input: z.infer<typeof loginSchema>;
    try {
      input = loginSchema.parse(await request.json());
    } catch {
      return apiError(400, "INVALID_REQUEST", "A valid email and password are required");
    }
    const upstream = await loginWeKnora(input.email, input.password);
    const principal: WeKnoraPrincipal = {
      userId: upstream.currentUser.user.id,
      sessionId: crypto.randomUUID(),
      tokenProvider: upstream.tokenProvider,
    };
    const directory = await createRequestWeKnoraManager(principal).getWorkspaceDirectory();
    const accessToken = await upstream.tokenProvider.getAccessToken();
    const refreshToken = await upstream.tokenProvider.getRefreshToken?.();
    if (!accessToken || !refreshToken) throw new Error("Invalid credentials");
    const created = await createAppSession({
      userId: upstream.currentUser.user.id,
      accessToken,
      refreshToken,
    });
    return Response.json(
      authSessionResponse(
        directory.user,
        directory.workspaces,
        created.session.idleExpiresAt,
        created.session.absoluteExpiresAt,
      ),
      { headers: { "Set-Cookie": appSessionCookie(created.token) } },
    );
  } catch (error) {
    return authRouteError(error);
  }
}
