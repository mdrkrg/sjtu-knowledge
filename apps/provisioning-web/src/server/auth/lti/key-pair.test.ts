// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { exportJWK } from "jose";
import { describe, expect, it } from "vitest";
import { importLtiKeyPair } from "./tool";

describe("importLtiKeyPair", () => {
  it("imports the private key and derives a usable public key from the PEM", async () => {
    // jose v6 private keys are non-extractable; see importLtiKeyPair in tool.ts.
    const { privateKey: privateObject, publicKey: publicObject } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const pem = privateObject.export({ type: "pkcs8", format: "pem" }).toString();

    const keyPair = await importLtiKeyPair(pem);

    expect(keyPair.privateKey.extractable).toBe(false);
    expect(keyPair.privateKey.usages).toContain("sign");
    expect(keyPair.publicKey.usages).toContain("verify");
    // The derived public key must match the one the PEM pair was created with.
    expect(await exportJWK(keyPair.publicKey)).toEqual(await exportJWK(publicObject));
  });
});
