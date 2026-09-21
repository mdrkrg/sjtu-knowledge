import { describe, expect, it } from "vitest";
import {
  DEFAULT_CANVAS_OAUTH_SCOPES,
  formatCanvasOauthScopes,
  parseCanvasOauthScopes,
} from "./canvas-oauth.js";

describe("parseCanvasOauthScopes", () => {
  it("defaults to the union every consumer of the shared credential reads", () => {
    expect(parseCanvasOauthScopes(undefined)).toEqual([
      "url:GET|/api/v1/users/:user_id/profile",
      "url:GET|/api/v1/users/:id",
      "url:GET|/api/v1/courses",
      "url:GET|/api/v1/courses/:id",
      "url:GET|/api/v1/courses/:course_id/enrollments",
      "url:GET|/api/v1/courses/:course_id/folders/:id",
      "url:GET|/api/v1/folders/:id",
      "url:GET|/api/v1/folders/:id/folders",
      "url:GET|/api/v1/folders/:id/files",
      "url:GET|/api/v1/files/:id",
    ]);
    expect(parseCanvasOauthScopes(undefined)).toEqual([...DEFAULT_CANVAS_OAUTH_SCOPES]);
  });

  it("treats an empty value like the default", () => {
    expect(parseCanvasOauthScopes("")).toEqual([...DEFAULT_CANVAS_OAUTH_SCOPES]);
  });

  it("treats blank or separator-only values like the default", () => {
    expect(parseCanvasOauthScopes("   ")).toEqual([...DEFAULT_CANVAS_OAUTH_SCOPES]);
    expect(parseCanvasOauthScopes(",")).toEqual([...DEFAULT_CANVAS_OAUTH_SCOPES]);
    expect(parseCanvasOauthScopes(" , ")).toEqual([...DEFAULT_CANVAS_OAUTH_SCOPES]);
  });

  it("splits, trims, and drops empty entries", () => {
    expect(
      parseCanvasOauthScopes(
        "url:GET|/api/v1/courses/:id, ,url:GET|/api/v1/courses/:course_id/users",
      ),
    ).toEqual(["url:GET|/api/v1/courses/:id", "url:GET|/api/v1/courses/:course_id/users"]);
  });
});

describe("formatCanvasOauthScopes", () => {
  it("joins scopes with a single space for the authorization URL", () => {
    expect(formatCanvasOauthScopes(["a", "b", "c"])).toBe("a b c");
  });
});
