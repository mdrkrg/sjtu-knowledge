// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describeLtiFailure, renderLtiErrorPage } from "./http";

const NULL_ISSUES = JSON.stringify([
  {
    expected: "string",
    code: "invalid_type",
    path: ["https://purl.imsglobal.org/spec/lti/claim/lis", "person_sourcedid"],
    message: "Invalid input: expected string, received null",
  },
  {
    expected: "string",
    code: "invalid_type",
    path: ["https://purl.imsglobal.org/spec/lti/claim/custom", "sis_user_id"],
    message: "Invalid input: expected string, received null",
  },
]);

const NULL_LAUNCH_MESSAGE = `[LTI] Launch verification failed: ${NULL_ISSUES}`;

describe("describeLtiFailure", () => {
  it("names the null identity claims and hides the raw JSON in details", () => {
    const view = describeLtiFailure(NULL_LAUNCH_MESSAGE);

    expect(view.summary).toContain("person_sourcedid");
    expect(view.summary).toContain("sis_user_id");
    expect(view.hint).toContain("jAccount");
    expect(view.details).toContain('"person_sourcedid"');
  });

  it("translates each known short verifier failure", () => {
    const cases: Array<[string, string]> = [
      ["[LTI] Launch verification failed: Nonce mismatch", "状态校验已失效"],
      ["[LTI] Launch verification failed: Nonce was not issued by this tool", "状态校验已失效"],
      ["[LTI] Launch verification failed: Issuer mismatch", "不是来自已配置的 Canvas 平台"],
      [
        "[LTI] Launch verification failed: Invalid client_id: expected abc, got def",
        "client_id 与门户配置不一致",
      ],
      ["issuer or client_id does not match the configured Canvas platform", "不是来自已配置"],
      [
        "[LTI] Login initiation failed for issuer 'x': No valid launch config found",
        "匹配的 LTI 部署配置",
      ],
      ["launch is missing the email claim", "没有发送邮箱"],
      ["id_token is missing the deployment_id claim", "缺少 deployment_id"],
      ["id_token is not a valid JWT", "格式无效"],
      ["missing id_token or state", "启动请求不完整"],
      ['deployment id "default" is reserved', "保留值"],
      ["deployment id must be 1-64 characters from [A-Za-z0-9:_-]", "格式不符合约定"],
      ["too many auto-captured LTI deployments", "已达上限"],
      ["failed to register the LTI deployment", "无法登记本次 LTI 部署"],
    ];

    for (const [message, expected] of cases) {
      const view = describeLtiFailure(message);
      expect(view.summary, message).toContain(expected);
      expect(view.details, message).toBe(message.replace(/^\[LTI\]\s*/u, ""));
    }
  });

  it("keeps an unknown verifier message verbatim without details", () => {
    const view = describeLtiFailure("[LTI] Launch verification failed: something new");

    expect(view.summary).toBe("Launch verification failed: something new");
    expect(view.details).toBeNull();
  });

  it("degrades to a generic summary for unrelated field errors", () => {
    const view = describeLtiFailure(
      '[LTI] Launch verification failed: [{"code":"invalid_type","path":["exp"],"message":"Invalid input: expected number, received undefined"}]',
    );

    expect(view.summary).toContain("未通过信息校验");
    expect(view.details).toContain('"exp"');
  });

  it("prefers the identity-claim summary over rule matching inside the JSON", () => {
    const view = describeLtiFailure(
      `[LTI] Launch verification failed: [{"code":"invalid_type","path":["https://purl.imsglobal.org/spec/lti/claim/custom","sis_user_id"],"message":"Invalid input: expected string, received null"}]`,
    );

    expect(view.summary).toContain("sis_user_id");
    expect(view.summary).not.toContain("未通过信息校验");
  });
});

describe("renderLtiErrorPage", () => {
  it("renders a headline, the summary, and a collapsed details block", () => {
    const html = renderLtiErrorPage(NULL_LAUNCH_MESSAGE);

    expect(html).toContain("<h1>无法进入课程供给门户</h1>");
    expect(html).toContain("sis_user_id");
    expect(html).toContain("<details>");
    expect(html).toContain("<summary>详细信息</summary>");
    expect(html).toContain("<pre>");
  });

  it("omits the details block when there is nothing extra to show", () => {
    const html = renderLtiErrorPage("[LTI] Launch verification failed: something new");

    expect(html).not.toContain("<details>");
  });

  it("escapes markup in both the summary and the details", () => {
    const html = renderLtiErrorPage('<img src=x onerror="alert(1)">');

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});
