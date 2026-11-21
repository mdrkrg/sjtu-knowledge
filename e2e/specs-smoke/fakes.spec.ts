import { createPublicKey, createVerify } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startFakeCanvas } from "../fakes/canvas";
import { startFakeWeknora } from "../fakes/weknora";
import { WEB_FAKE_ACCOUNTS, WEB_FAKE_PASSWORD } from "../fakes/weknora-web";

const PORT = 4390;
const SECRET = "smoke-secret";
const API_KEY = "smoke-api-key";
const CANVAS_CLIENT_ID = "smoke-canvas-client";
const CANVAS_CLIENT_SECRET = "smoke-canvas-secret";

test("fake weknora + canvas behave per contract", async () => {
  const weknora = await startFakeWeknora({
    port: PORT,
    ltiSharedSecret: SECRET,
    platformApiKey: API_KEY,
  });
  const canvas = await startFakeCanvas({
    port: PORT + 1,
    clientId: CANVAS_CLIENT_ID,
    clientSecret: CANVAS_CLIENT_SECRET,
  });
  try {
    const tenant = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants`,
      { name: "ws-a" },
      { "X-API-Key": API_KEY },
    );
    expect(tenant.status).toBe(201);
    expect(tenant.body.data.id).toBe("1");

    const user = await post(
      `http://127.0.0.1:${PORT}/api/v1/system/admin/users/create`,
      { username: "S1", email: "S1@users.lti.invalid" },
      { "X-API-Key": API_KEY },
    );
    expect(user.status).toBe(201);
    expect(user.body.user.id).toBe("1001");

    const noop = await post(
      `http://127.0.0.1:${PORT}/api/v1/system/admin/users/create`,
      { username: "S1", email: "S1@users.lti.invalid" },
      { "X-API-Key": API_KEY },
    );
    expect(noop.status).toBe(200);
    expect(noop.body.user.id).toBe("1001");

    // Upstream pin (ba03be7): a partial identity conflict is a hard 409,
    // never a 200 claim of a mismatched account.
    const partialEmail = await post(
      `http://127.0.0.1:${PORT}/api/v1/system/admin/users/create`,
      { username: "other", email: "S1@users.lti.invalid" },
      { "X-API-Key": API_KEY },
    );
    expect(partialEmail.status).toBe(409);
    expect(partialEmail.body.error).toContain("conflicting existing identities");

    const partialUsername = await post(
      `http://127.0.0.1:${PORT}/api/v1/system/admin/users/create`,
      { username: "S1", email: "other@users.lti.invalid" },
      { "X-API-Key": API_KEY },
    );
    expect(partialUsername.status).toBe(409);

    const member = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { email: "S1@users.lti.invalid", role: "admin" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(member.status).toBe(201);
    expect(member.body.data.user_id).toBe("1001");

    // Fork semantics: re-adding an existing member is a conflict, not a noop.
    const memberDup = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { email: "S1@users.lti.invalid", role: "viewer" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(memberDup.status).toBe(409);

    // The fork binds email as required,email and role as required, so a
    // missing or malformed identity is a 400 before anything is looked up.
    const missingEmail = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { role: "viewer" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(missingEmail.status).toBe(400);

    const malformedEmail = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { email: "not-an-email", role: "viewer" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(malformedEmail.status).toBe(400);

    // A well-formed email with no account is a 404, not a binding failure.
    const unknownEmail = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { email: "nobody@users.lti.invalid", role: "viewer" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(unknownEmail.status).toBe(404);

    // The handler re-checks TenantRole.IsValid(), so an unknown role is a 400
    // even when the body binds.
    const badRole = await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants/1/members`,
      { email: "S1@users.lti.invalid", role: "member" },
      { "X-API-Key": API_KEY, "X-Tenant-ID": "1" },
    );
    expect(badRole.status).toBe(400);

    // Tenant search: LIKE keyword, 1-based pages, page_size clamp, and the
    // cross-tenant item shape are all part of the daemon's adoption contract.
    const search = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/tenants/search?keyword=ws-a&page_size=1`,
      { headers: { "X-API-Key": API_KEY } },
    );
    const searchBody = (await search.json()) as {
      data: {
        items: Array<{ id: string; name: string; description?: string }>;
        total: number;
        page: number;
        page_size: number;
      };
    };
    expect(search.status).toBe(200);
    expect(searchBody.data).toMatchObject({ total: 1, page: 1, page_size: 1 });
    expect(searchBody.data.items).toEqual([{ id: "1", name: "ws-a", description: "" }]);

    const searchPage2 = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/tenants/search?keyword=ws&page=2&page_size=1`,
      { headers: { "X-API-Key": API_KEY } },
    );
    const searchPage2Body = (await searchPage2.json()) as {
      data: { items: Array<{ id: string }>; total: number };
    };
    expect(searchPage2Body.data.total).toBe(1);
    expect(searchPage2Body.data.items).toEqual([]);

    const tenantScoped = { "X-API-Key": API_KEY, "X-Tenant-ID": "1" };
    const kbCreated = await post(
      `http://127.0.0.1:${PORT}/api/v1/knowledge-bases`,
      { name: "course-101", embedding_model_id: "embed-test", summary_model_id: "summary-test" },
      tenantScoped,
    );
    expect(kbCreated.status).toBe(200);
    expect(kbCreated.body.data).toMatchObject({
      embedding_model_id: "embed-test",
      summary_model_id: "summary-test",
    });
    const kbId = kbCreated.body.data.id as string;

    const kbList = await fetch(`http://127.0.0.1:${PORT}/api/v1/knowledge-bases`, {
      headers: tenantScoped,
    });
    const kbListBody = (await kbList.json()) as {
      data: Array<{ id: string; name: string; tenant_id: number }>;
    };
    expect(kbList.status).toBe(200);
    expect(kbListBody.data).toContainEqual({
      id: kbId,
      name: "course-101",
      description: "",
      tenant_id: 1,
      embedding_model_id: "embed-test",
      summary_model_id: "summary-test",
    });

    const dsCreated = await post(
      `http://127.0.0.1:${PORT}/api/v1/datasource`,
      { type: "canvas", name: "course-101", knowledge_base_id: kbId },
      tenantScoped,
    );
    expect(dsCreated.status).toBe(200);
    const dsId = dsCreated.body.data.id as string;

    const dsList = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/datasource?kb_id=${encodeURIComponent(kbId)}`,
      { headers: tenantScoped },
    );
    const dsListBody = (await dsList.json()) as {
      data: Array<{ id: string; name: string; tenant_id: number; knowledge_base_id: string }>;
    };
    expect(dsList.status).toBe(200);
    expect(dsListBody.data).toContainEqual({
      id: dsId,
      name: "course-101",
      tenant_id: 1,
      knowledge_base_id: kbId,
    });

    const missingKbList = await fetch(`http://127.0.0.1:${PORT}/api/v1/datasource?kb_id=missing`, {
      headers: tenantScoped,
    });
    expect(missingKbList.status).toBe(404);

    const mint = await post(`http://127.0.0.1:${PORT}/__test/tickets`, {
      user_id: "1001",
      context_id: "c".repeat(40),
      roles: ["Learner"],
    });
    const ticket = mint.body.ticket as string;
    expect(typeof ticket).toBe("string");

    const redeem = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket },
      { Authorization: `Bearer ${SECRET}` },
    );
    expect(redeem.status).toBe(200);
    expect(redeem.body.user_id).toBe("1001");
    expect(redeem.body.context_id).toBe("c".repeat(40));
    expect(redeem.body.roles).toEqual(["Learner"]);
    expect(typeof redeem.body.access_token).toBe("string");

    const replay = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket },
      { Authorization: `Bearer ${SECRET}` },
    );
    expect(replay.status).toBe(409);

    const unknown = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket: "nope" },
      { Authorization: `Bearer ${SECRET}` },
    );
    expect(unknown.status).toBe(410);

    const noSecret = await post(`http://127.0.0.1:${PORT}/lti/tickets/redeem`, { ticket }, {});
    expect(noSecret.status).toBe(401);

    // The fork binds tenant_id as *uint64: an explicit null is a nil pointer,
    // i.e. the same default-workspace path as an absent field.
    const nullTenantMint = await post(`http://127.0.0.1:${PORT}/__test/tickets`, {
      user_id: "1001",
    });
    const nullTenant = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket: nullTenantMint.body.ticket, tenant_id: null },
      { Authorization: `Bearer ${SECRET}` },
    );
    expect(nullTenant.status).toBe(200);
    expect(nullTenant.body.user_id).toBe("1001");
    expect(typeof nullTenant.body.access_token).toBe("string");

    // The fork binds tenant_id as *uint64; negatives fail the JSON binding
    // before the ticket is touched.
    const badTenant = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket, tenant_id: -1 },
      { Authorization: `Bearer ${SECRET}` },
    );
    expect(badTenant.status).toBe(400);

    const switchOk = await post(
      `http://127.0.0.1:${PORT}/api/v1/auth/switch-tenant`,
      { tenant_id: 1, refresh_token: redeem.body.refresh_token },
      { Authorization: `Bearer ${redeem.body.access_token}` },
    );
    expect(switchOk.status).toBe(200);
    expect(switchOk.body.active_tenant.id).toBe(1);

    const me = await fetch(`http://127.0.0.1:${PORT}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${switchOk.body.token}` },
    });
    const meBody = (await me.json()) as { data: { tenant: { id: number } } };
    expect(meBody.data.tenant.id).toBe(1);

    await post(
      `http://127.0.0.1:${PORT}/api/v1/tenants`,
      { name: "ws-b" },
      { "X-API-Key": API_KEY },
    );
    // The knowledge-base list is tenant-scoped: tenant 2 has no KBs.
    const otherTenantKbList = await fetch(`http://127.0.0.1:${PORT}/api/v1/knowledge-bases`, {
      headers: { "X-API-Key": API_KEY, "X-Tenant-ID": "2" },
    });
    expect(((await otherTenantKbList.json()) as { data: unknown[] }).data).toEqual([]);

    const mint2 = await post(`http://127.0.0.1:${PORT}/__test/tickets`, { user_id: "1001" });
    const redeem2 = await post(
      `http://127.0.0.1:${PORT}/lti/tickets/redeem`,
      { ticket: mint2.body.ticket },
      { Authorization: `Bearer ${SECRET}` },
    );
    const denied = await post(
      `http://127.0.0.1:${PORT}/api/v1/auth/switch-tenant`,
      { tenant_id: 2 },
      { Authorization: `Bearer ${redeem2.body.access_token}` },
    );
    expect(denied.status).toBe(403);

    // The fork binds tenant_id as required uint64; required rejects 0 at bind
    // time, so an explicit 0 is a 400 validation error, not a 403.
    const zeroTenant = await post(
      `http://127.0.0.1:${PORT}/api/v1/auth/switch-tenant`,
      { tenant_id: 0 },
      { Authorization: `Bearer ${redeem2.body.access_token}` },
    );
    expect(zeroTenant.status).toBe(400);

    const seeded = await post(`http://127.0.0.1:${PORT + 1}/__test/seed`, {
      users: [
        { name: "Teacher", email: "teacher@sjtu.edu.cn", loginId: "teacher", sisUserId: "1001" },
        { name: "Student", email: "student@sjtu.edu.cn", loginId: "student", sisUserId: "2001" },
      ],
      terms: [{ key: "term", name: "2026 Autumn", sisTermId: "2026-autumn" }],
      courses: [
        {
          key: "cs101",
          name: "Data Structures",
          code: "PW-CS101",
          sisCourseId: "SIS-101",
          termKey: "term",
          teacherEmails: ["teacher@sjtu.edu.cn"],
          studentEmails: ["student@sjtu.edu.cn"],
        },
        {
          key: "cs102",
          name: "Algorithms",
          code: "PW-CS102",
          termKey: "term",
          teacherEmails: ["teacher@sjtu.edu.cn"],
          studentEmails: [],
        },
      ],
    });
    expect(seeded.status).toBe(200);
    expect(seeded.body.courses[0].ltiContextId).toMatch(/^[0-9a-f]{40}$/);
    expect(seeded.body.courses[1].sisCourseId).toBeNull();

    // Canvas validates client_id at authorize time; an unknown client is a
    // 401 invalid_client before any code is issued.
    const unknownClient = await fetch(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/auth?client_id=other&response_type=code&redirect_uri=http%3A%2F%2Fportal%2Fcb`,
      { redirect: "manual" },
    );
    expect(unknownClient.status).toBe(401);
    expect((await unknownClient.json()) as { error_description?: string }).toMatchObject({
      error: "invalid_client",
      error_description: "unknown client",
    });

    const authorize = await fetch(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/auth?client_id=${CANVAS_CLIENT_ID}&response_type=code&redirect_uri=http%3A%2F%2Fportal%2Fcb&state=st1`,
      { redirect: "manual" },
    );
    const location = authorize.headers.get("location") ?? "";
    const code = new URL(location).searchParams.get("code") ?? "";
    expect(authorize.status).toBe(302);
    expect(location).toContain("state=st1");

    // The confidential key's secret is checked before the grant type; a
    // mismatch is a 401 invalid_client and must leave the code unconsumed.
    const badSecret = await post(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/token`,
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CANVAS_CLIENT_ID,
        client_secret: "wrong",
        code,
        redirect_uri: "http://portal/cb",
      }),
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
    expect(badSecret.status).toBe(401);
    expect(badSecret.body.error_description).toBe("invalid client");

    const token = await post(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/token`,
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CANVAS_CLIENT_ID,
        client_secret: CANVAS_CLIENT_SECRET,
        code,
        redirect_uri: "http://portal/cb",
      }),
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
    expect(token.status).toBe(200);
    expect(typeof token.body.access_token).toBe("string");

    const reused = await post(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/token`,
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CANVAS_CLIENT_ID,
        client_secret: CANVAS_CLIENT_SECRET,
        code,
        redirect_uri: "http://portal/cb",
      }),
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
    expect(reused.status).toBe(400);

    // HTTP Basic carries the same credentials (Canvas reads basic_user/
    // basic_pass when the body params are absent).
    const basicAuthorize = await fetch(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/auth?client_id=${CANVAS_CLIENT_ID}&response_type=code&redirect_uri=http%3A%2F%2Fportal%2Fcb`,
      { redirect: "manual" },
    );
    const basicCode =
      new URL(basicAuthorize.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const basicToken = await post(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/token`,
      new URLSearchParams({
        grant_type: "authorization_code",
        code: basicCode,
        redirect_uri: "http://portal/cb",
      }),
      {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${CANVAS_CLIENT_ID}:${CANVAS_CLIENT_SECRET}`).toString("base64")}`,
      },
    );
    expect(basicToken.status).toBe(200);
    expect(typeof basicToken.body.access_token).toBe("string");

    const auth = { Authorization: `Bearer ${token.body.access_token}` };
    const profile = await fetch(`http://127.0.0.1:${PORT + 1}/api/v1/users/self/profile`, {
      headers: auth,
    });
    const profileBody = (await profile.json()) as { sis_user_id?: string };
    expect(profileBody.sis_user_id).toBe("1001");

    const course = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses/1?include[]=lti_context_id&include[]=term`,
      { headers: auth },
    );
    const courseBody = (await course.json()) as {
      lti_context_id?: string;
      sis_course_id?: string;
      term: { name: string };
    };
    expect(typeof courseBody.lti_context_id).toBe("string");
    expect(courseBody.sis_course_id).toBe("SIS-101");
    expect(courseBody.term.name).toBe("2026 Autumn");

    const plainCourse = await fetch(`http://127.0.0.1:${PORT + 1}/api/v1/courses/1`, {
      headers: auth,
    });
    const plainBody = (await plainCourse.json()) as { lti_context_id?: string };
    expect(plainBody.lti_context_id).toBeUndefined();

    const sisCourse = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses/sis_course_id:SIS-101?include[]=lti_context_id`,
      { headers: auth },
    );
    expect(((await sisCourse.json()) as { id: number }).id).toBe(1);
    const courseCodeLookup = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses/sis_course_id:PW-CS101`,
      { headers: auth },
    );
    expect(courseCodeLookup.status).toBe(404);

    const enrollments = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses/1/enrollments?type[]=StudentEnrollment&include[]=email&include[]=sis_user_id`,
      { headers: auth },
    );
    const enrollmentsBody = (await enrollments.json()) as Array<{
      user: { sis_user_id?: string; email: string };
    }>;
    expect(enrollmentsBody.length).toBe(1);
    expect(enrollmentsBody[0].user.sis_user_id).toBe("2001");
    expect(enrollmentsBody[0].user.email).toBe("student@sjtu.edu.cn");

    const courseList = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses?enrollment_state=active`,
      { headers: auth },
    );
    const courseListBody = (await courseList.json()) as Array<{
      enrollments: Array<{ type: string }>;
    }>;
    expect(courseListBody.length).toBe(2);
    expect(courseListBody[0].enrollments[0].type).toBe("teacher");

    // Canvas paginates the course index and pages are chased through Link.
    const firstPage = await fetch(
      `http://127.0.0.1:${PORT + 1}/api/v1/courses?enrollment_state=active&per_page=1`,
      { headers: auth },
    );
    const firstPageBody = (await firstPage.json()) as Array<{ id: number }>;
    expect(firstPageBody).toHaveLength(1);
    const nextHref =
      (firstPage.headers.get("link") ?? "").match(/<([^>]+)>;\s*rel="next"/i)?.[1] ?? "";
    expect(nextHref).not.toBe("");
    const secondPage = await fetch(nextHref, { headers: auth });
    const secondPageBody = (await secondPage.json()) as Array<{ id: number }>;
    expect(secondPageBody).toHaveLength(1);
    expect(secondPageBody[0]?.id).not.toBe(firstPageBody[0]?.id);
    expect(secondPage.headers.get("link")).toBeNull();

    const refresh = await post(
      `http://127.0.0.1:${PORT + 1}/login/oauth2/token`,
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: CANVAS_CLIENT_ID,
        client_secret: CANVAS_CLIENT_SECRET,
        refresh_token: token.body.refresh_token,
      }),
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
    expect(refresh.status).toBe(200);
    expect(refresh.body.refresh_token).toBeUndefined();

    const badBearer = await fetch(`http://127.0.0.1:${PORT + 1}/api/v1/users/self/profile`, {
      headers: { Authorization: "Bearer bogus" },
    });
    expect(badBearer.status).toBe(401);
  } finally {
    await weknora.close();
    await canvas.close();
  }
});

test("fake canvas LTI platform surface", async () => {
  const LTI_PORT = PORT + 2;
  const LTI_CLIENT_ID = "smoke-portal-lti-client";
  const canvas = await startFakeCanvas({
    port: LTI_PORT,
    clientId: CANVAS_CLIENT_ID,
    clientSecret: CANVAS_CLIENT_SECRET,
    lti: {
      clientId: LTI_CLIENT_ID,
      loginInitiationUrl: "http://127.0.0.1:3999/api/lti/login",
      targetLinkUri: "http://127.0.0.1:3999/courses",
    },
  });
  try {
    const base = `http://127.0.0.1:${LTI_PORT}`;
    const seeded = await post(`${base}/__test/seed`, {
      users: [
        { name: "王岩", email: "wangyan@sjtu.edu.cn", loginId: "wangyan", sisUserId: "25510001" },
      ],
      courses: [],
    });
    expect(seeded.status).toBe(200);
    await post(`${base}/__test/config`, { loginAsUserId: seeded.body.users[0].id });

    const jwks = await fetch(`${base}/api/lti/security/jwks`);
    const jwksBody = (await jwks.json()) as { keys: Array<Record<string, string>> };
    expect(jwks.status).toBe(200);
    expect(jwksBody.keys[0]).toMatchObject({
      kid: "canvas-e2e-lti-key-1",
      alg: "RS256",
      use: "sig",
    });

    // User navigation placement auto-submits the login initiation; the
    // legacy variant models Canvas builds that send no deployment field.
    const nav = await fetch(`${base}/user-navigation/portal`);
    const navHtml = await nav.text();
    expect(navHtml).toContain('action="http://127.0.0.1:3999/api/lti/login"');
    expect(navHtml).toContain(`value="${LTI_CLIENT_ID}"`);
    expect(navHtml).toContain('name="lti_deployment_id"');
    const legacyNav = await fetch(`${base}/user-navigation/portal?deployment=legacy`);
    expect(await legacyNav.text()).not.toContain("lti_deployment_id");

    const unknownLtiClient = await fetch(
      `${base}/api/lti/authorize_redirect?client_id=other&redirect_uri=http%3A%2F%2F127.0.0.1%3A3999%2Fapi%2Flti%2Flaunch`,
    );
    expect(unknownLtiClient.status).toBe(401);

    const authorize = await fetch(
      `${base}/api/lti/authorize_redirect?` +
        new URLSearchParams({
          client_id: LTI_CLIENT_ID,
          redirect_uri: "http://127.0.0.1:3999/api/lti/launch",
          login_hint: "1",
          nonce: "nonce-abc",
          state: "state-xyz",
          target_link_uri: "http://127.0.0.1:3999/courses",
        }),
    );
    expect(authorize.status).toBe(200);
    const launchHtml = await authorize.text();
    expect(launchHtml).toContain('action="http://127.0.0.1:3999/api/lti/launch"');

    const idToken = launchHtml.match(/name="id_token" value="([^"]+)"\/>/)?.[1] ?? "";
    const stateEchoed = launchHtml.match(/name="state" value="([^"]+)"/)?.[1] ?? "";
    expect(idToken).not.toBe("");
    expect(stateEchoed).toBe("state-xyz");

    const [header, payload, signature] = idToken.split(".");
    const headerBody = JSON.parse(Buffer.from(header, "base64url").toString()) as {
      kid: string;
    };
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
      string,
      unknown
    >;
    expect(headerBody.kid).toBe("canvas-e2e-lti-key-1");
    expect(claims.iss).toBe(base);
    expect(claims.aud).toBe(LTI_CLIENT_ID);
    expect(claims.nonce).toBe("nonce-abc");
    expect(claims.email).toBe("wangyan@sjtu.edu.cn");
    // family_name is deliberately omitted (the portal patches for this).
    expect("family_name" in claims).toBe(false);
    expect(claims["https://purl.imsglobal.org/spec/lti/claim/custom"]).toMatchObject({
      user_id: String(seeded.body.users[0].id),
      sis_user_id: "25510001",
    });

    // The published JWKS must verify the id_token signature.
    const platformKey = createPublicKey({ key: jwksBody.keys[0], format: "jwk" });
    const signatureBytes = Buffer.from(signature, "base64url");
    expect(
      createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(platformKey, signatureBytes),
    ).toBe(true);
  } finally {
    await canvas.close();
  }
});

test("fake web retrieval answers with the v2 citation wire shape", async () => {
  const fake = await startFakeWeknora({
    port: 0,
    ltiSharedSecret: SECRET,
    platformApiKey: API_KEY,
    web: true,
  });
  try {
    const login = await post(`${fake.url}/api/v1/auth/login`, {
      email: WEB_FAKE_ACCOUNTS[0].email,
      password: WEB_FAKE_PASSWORD,
    });
    expect(login.status).toBe(200);
    const auth = {
      Authorization: `Bearer ${login.body.token}`,
      "X-Tenant-ID": String(login.body.active_tenant.id),
    };

    const retrieve = await post(
      `${fake.url}/api/v1/knowledge-retrieve`,
      { query: "调试流程" },
      auth,
    );
    expect(retrieve.status).toBe(200);

    const results = retrieve.body.data.results as Array<Record<string, unknown>>;
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) {
      // The consumer reads citations only; a lingering content_segments shape would hide that.
      expect(result).not.toHaveProperty("content_segments");
      expect(result.artifact_available).toBe(true);
      expect(result.parse_attempt).toBe(1);
      expect(typeof result.artifact_sha256).toBe("string");

      const content = result.content as string;
      const citations = result.citations as Array<Record<string, unknown>>;
      expect(citations).toHaveLength(1);
      const [citation] = citations;
      expect(citation).toMatchObject({
        text: content,
        chunk_id: result.id,
        knowledge_id: result.knowledge_id,
        start_at: 0,
        content_revision: 0,
        locatable: true,
      });
      expect(citation.end_at).toBe(Array.from(content).length);

      const artifactResponse = await fetch(
        `${fake.url}/api/v1/knowledge/${String(result.knowledge_id)}/artifact?type=markdown&attempt=1`,
        { headers: auth },
      );
      expect(artifactResponse.status).toBe(200);
      const artifact = (await artifactResponse.json()) as {
        data: { content: string; sha256: string };
      };
      expect(artifact.data.sha256).toBe(result.artifact_sha256);
      const runes = Array.from(artifact.data.content);
      expect(runes.slice(citation.start_at as number, citation.end_at as number).join("")).toBe(
        citation.text,
      );
    }

    const knowledgeId = String(results[0].knowledge_id);
    const reparse = await post(`${fake.url}/api/v1/knowledge/${knowledgeId}/reparse`, {}, auth);
    expect(reparse.status).toBe(200);
    const reparsed = await post(
      `${fake.url}/api/v1/knowledge-retrieve`,
      { query: "调试流程", knowledge_ids: [knowledgeId] },
      auth,
    );
    expect(reparsed.status).toBe(200);
    expect(reparsed.body.data.results).toEqual([
      expect.objectContaining({
        parse_attempt: 2,
        citations: [expect.objectContaining({ content_revision: 0, locatable: true })],
      }),
    ]);
  } finally {
    await fake.close();
  }
});

async function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  // biome-ignore lint/suspicious/noExplicitAny: smoke assertions poke arbitrary payloads
): Promise<{ status: number; body: any }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" || body instanceof URLSearchParams ? body : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
