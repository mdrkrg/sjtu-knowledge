import { type FakeServer, startFakeServer } from "./support";

export interface FakeWeknoraOptions {
  port: number;
  /**
   * Expected values for the two credential families the real fork checks:
   * the redeem Bearer shared secret (web → fake) and the platform API key
   * (daemon → fake, X-API-Key header).
   */
  ltiSharedSecret: string;
  platformApiKey: string;
}

/**
 * WeKnora stand-in. Scaffold version records requests and answers nothing:
 * full LTI + platform API behavior lands with the fake-weknora commit; until
 * then every non-control route answers 404 so wiring bugs surface loudly.
 */
export async function startFakeWeknora(options: FakeWeknoraOptions): Promise<FakeServer> {
  return startFakeServer({
    name: "weknora",
    port: options.port,
    handle: () => Promise.resolve(false),
  });
}
