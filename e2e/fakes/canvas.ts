import { type FakeServer, startFakeServer } from "./support";

export interface FakeCanvasOptions {
  port: number;
}

/**
 * Canvas stand-in. Scaffold version records requests and answers nothing:
 * OAuth, profile, courses, and enrollments endpoints land with the
 * fake-canvas commit; until then every non-control route answers 404.
 */
export async function startFakeCanvas(options: FakeCanvasOptions): Promise<FakeServer> {
  return startFakeServer({
    name: "canvas",
    port: options.port,
    handle: () => Promise.resolve(false),
  });
}
