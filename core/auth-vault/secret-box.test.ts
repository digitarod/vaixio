import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSecret, sealSecret } from "./secret-box.js";

describe("secret-box", () => {
  const original = process.env.VAULT_ENCRYPTION_KEY;
  beforeAll(() => {
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });
  afterAll(() => {
    if (original === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = original;
  });

  it("round-trips and never contains the plaintext", () => {
    const sealed = sealSecret("channel-token", "c1:access_token");
    expect(sealed).not.toContain("channel-token");
    expect(openSecret(sealed, "c1:access_token")).toBe("channel-token");
    expect(sealSecret("channel-token", "c1:access_token")).not.toBe(sealed);
  });

  it("cannot be opened for another customer or purpose, or after tampering", () => {
    const sealed = sealSecret("channel-token", "c1:access_token");
    expect(() => openSecret(sealed, "c2:access_token")).toThrow();
    expect(() => openSecret(sealed, "c1:channel_secret")).toThrow();
    expect(() => openSecret(`${sealed.slice(0, -4)}AAAA`, "c1:access_token")).toThrow();
    expect(() => openSecret("plain", "c1:access_token")).toThrow();
  });
});
