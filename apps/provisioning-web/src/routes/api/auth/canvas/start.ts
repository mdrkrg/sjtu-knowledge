import { createCanvasAuthorization } from "@/server/auth/oauth";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const courseIdValue = new URL(request.url).searchParams.get("courseId");
  const courseId = courseIdValue === null ? null : Number(courseIdValue);
  const intendedCourseId =
    courseId !== null && Number.isSafeInteger(courseId) && courseId > 0 ? courseId : null;
  const authorization = await createCanvasAuthorization(new Date(), intendedCourseId);
  return new Response(null, {
    status: 303,
    headers: { Location: authorization.url.href, "Cache-Control": "no-store" },
  });
}
