import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));

const { mountConnectGuard } = await import("./connect-guard.js");
const { signState } = await import("./oauth-flow.js");

/** start/callbackの本体が呼ばれたか（＝トークン保存まで進めるか）を、後段のハンドラで確かめる。 */
describe("connect guard", () => {
  let server: Server;
  let host: string;
  let session: string | undefined | Error;
  const reached: string[] = [];

  beforeAll(async () => {
    process.env.OAUTH_STATE_SECRET = "test-secret";
    const app = express();
    mountConnectGuard(app, async () => {
      if (session instanceof Error) throw session;
      return session;
    });
    app.get("/oauth/instagram/:step", (req, res) => {
      reached.push(req.params.step);
      res.send("reached");
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") host = `127.0.0.1:${address.port}`;
    process.env.VAIXIO_PUBLIC_BASE_URL = `http://${host}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    delete process.env.OAUTH_STATE_SECRET;
    delete process.env.VAIXIO_PUBLIC_BASE_URL;
    delete process.env.VAIXIO_ALLOWED_HOSTS;
  });
  beforeEach(() => {
    reached.length = 0;
    session = undefined;
    delete process.env.VAIXIO_ALLOWED_HOSTS;
  });

  const get = async (path: string) => {
    const res = await fetch(`http://${host}${path}`, { redirect: "manual" });
    return { status: res.status, location: res.headers.get("location") ?? "" };
  };
  const callback = (customer: string, returnHost?: string) =>
    `/oauth/instagram/callback?code=c&state=${encodeURIComponent(signState(customer, returnHost))}`;

  it("sends anonymous visitors to the login page on start and callback", async () => {
    expect((await get("/oauth/instagram/start?customer=shop")).location).toBe("/login?reason=connect");
    expect((await get(callback("shop", host))).location).toBe("/login?reason=connect");
    expect(reached).toEqual([]);
  });

  it("lets the logged-in customer start, filling in the customer when omitted", async () => {
    session = "shop";
    expect((await get("/oauth/instagram/start")).location).toBe("/oauth/instagram/start?customer=shop");
    expect((await get("/oauth/instagram/start?customer=shop")).status).toBe(200);
    expect(reached).toEqual(["start"]);
  });

  it("refuses another customer's start, including repeated query parameters", async () => {
    session = "shop";
    expect((await get("/oauth/instagram/start?customer=victim")).location).toContain("connect_error=instagram");
    expect((await get("/oauth/instagram/start?customer=shop&customer=victim")).location).toContain("connect_error");
    expect(reached).toEqual([]);
  });

  it("refuses a callback for a connection started by another customer", async () => {
    session = "victim";
    expect((await get(callback("attacker", host))).location).toContain("connect_error=instagram");
    expect(reached).toEqual([]);
    session = "attacker";
    expect((await get(callback("attacker", host))).status).toBe(200);
  });

  it("replays the callback on the host that started the connection before checking the session", async () => {
    process.env.VAIXIO_ALLOWED_HOSTS = "127.0.0.1,dash.example.com";
    const { location } = await get(callback("shop", "dash.example.com"));
    expect(location).toMatch(/^http:\/\/dash\.example\.com(:\d+)?\/oauth\/instagram\/callback\?code=c&state=/);
    expect(reached).toEqual([]);
  });

  it("does not forward to a host that is not allowed, and still requires the session", async () => {
    process.env.VAIXIO_ALLOWED_HOSTS = "127.0.0.1";
    expect((await get(callback("shop", "evil.example.com"))).location).toBe("/login?reason=connect");
  });

  it("fails closed with 503 when the session cannot be checked", async () => {
    session = new Error("db down");
    expect((await get("/oauth/instagram/start?customer=shop")).status).toBe(503);
    expect((await get(callback("shop", host))).status).toBe(503);
    expect(reached).toEqual([]);
  });
});
