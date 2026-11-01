import { z } from "zod";
import { requireCsrf } from "@/server/auth/csrf";
import { establishAppSession } from "@/server/auth/session";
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
    const { created, cookies } = await establishAppSession(request, {
      userId: upstream.currentUser.user.id,
      accessToken,
      refreshToken,
      authMethod: "password",
    });
    const headers = new Headers();
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    headers.set("Cache-Control", "no-store");
    return Response.json(
      authSessionResponse({
        user: directory.user,
        workspaces: directory.workspaces,
        expiresAt: created.session.idleExpiresAt,
        absoluteExpiresAt: created.session.absoluteExpiresAt,
        sessionId: created.session.id,
      }),
      { headers },
    );
  } catch (error) {
    return authRouteError(error);
  }
}
