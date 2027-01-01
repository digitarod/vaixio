import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as tokenStore from "../../core/auth-vault/token-store.js";
import { closeDb } from "../../core/db/client.js";
import { upsertCustomer } from "../../core/db/repositories/customers.js";
import { createDashboardInvite } from "../../core/db/repositories/dashboard-invites.js";
import { mountDashboardApi } from "./mount.js";

/**
 * サービス層のユニットテスト(auth-service.test.ts)ではCookie配線・HTTPステータスコードを
 * 検証できないため、実際にExpressアプリを起動してHTTP経由で確認する統合テスト。
 */
const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("dashboard-api HTTP routing", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    mountDashboardApi(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  });

  it("register -> me works via cookie, and unauthenticated /me is 401", async () => {
    const slug = `http-test-${Date.now()}`;
    const { token } = await createDashboardInvite((await upsertCustomer(slug, "テスト店")).id);
    const email = `http-${Date.now()}@example.com`;

    const registerRes = await fetch(`${baseUrl}/dashboard-api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_token: token, email, password: "hunter2hunter2" }),
    });
    expect(registerRes.status).toBe(201);
    const cookie = registerRes.headers.get("set-cookie");
    expect(cookie).toContain("dashboard_session=");
    expect(cookie).toContain("HttpOnly");

    const meRes = await fetch(`${baseUrl}/dashboard-api/me`, { headers: { Cookie: cookie ?? "" } });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toMatchObject({ email, customerSlug: slug, customerName: "テスト店" });

    const unauthedRes = await fetch(`${baseUrl}/dashboard-api/me`);
    expect(unauthedRes.status).toBe(401);
  });

  it("shows the inviting customer's name without consuming the invite", async () => {
    const { token } = await createDashboardInvite((await upsertCustomer(`http-invite-${Date.now()}`, "テスト店")).id);
    const lookup = (invite_token: string) =>
      fetch(`${baseUrl}/dashboard-api/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_token }),
      });
    for (let i = 0; i < 2; i += 1) expect(await (await lookup(token)).json()).toEqual({ customerName: "テスト店" });
    expect((await lookup("bogus")).status).toBe(404);
  });

  it("returns the account id and the connected date of its own connections only, never the tokens", async () => {
    const slug = `http-test-conn-${Date.now()}`;
    const { token } = await createDashboardInvite((await upsertCustomer(slug, "テスト店")).id);
    const registerRes = await fetch(`${baseUrl}/dashboard-api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_token: token, email: `conn-${Date.now()}@example.com`, password: "hunter2hunter2" }),
    });
    const record = { platform: "tiktok", accessToken: "ACCESS", refreshToken: "REFRESH", accountId: "open-1", accountName: "サロン", obtainedAt: "2027-01-01T05:00:00.000Z", expiresAt: null };
    const spy = vi.spyOn(tokenStore, "listOAuthTokens").mockResolvedValue([
      { ...record, customer: slug, connectedAt: "2026-12-30T03:00:00.000Z" },
      { ...record, customer: slug, platform: "instagram", refreshToken: undefined },
      { ...record, customer: "other-shop", accountId: "other" },
    ]);

    const res = await fetch(`${baseUrl}/dashboard-api/connections`, { headers: { Cookie: registerRes.headers.get("set-cookie") ?? "" } });
    spy.mockRestore();
    expect(await res.json()).toEqual({
      connections: [
        { platform: "tiktok", accountId: "open-1", accountName: "サロン", connectedAt: "2026-12-30T03:00:00.000Z", expiresAt: null, autoRefresh: true },
        // 記録を始める前の連携では、自動更新の時刻(obtainedAt)を連携日として見せない
        { platform: "instagram", accountId: "open-1", accountName: "サロン", connectedAt: null, expiresAt: null, autoRefresh: false },
      ],
    });
  });

  it("rejects registration with a short password", async () => {
    const slug = `http-test-short-${Date.now()}`;
    const { token } = await createDashboardInvite((await upsertCustomer(slug, "テスト店")).id);

    const res = await fetch(`${baseUrl}/dashboard-api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_token: token, email: "short@example.com", password: "short" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for an unknown invite, and ignores customer_slug", async () => {
    const res = await fetch(`${baseUrl}/dashboard-api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_token: "no-such-invite", customer_slug: "admin", email: "x@example.com", password: "hunter2hunter2" }),
    });
    expect(res.status).toBe(404);
  });

  it("logout clears the session so a subsequent /me is 401", async () => {
    const slug = `http-test-logout-${Date.now()}`;
    const { token } = await createDashboardInvite((await upsertCustomer(slug, "テスト店")).id);
    const email = `logout-http-${Date.now()}@example.com`;

    const registerRes = await fetch(`${baseUrl}/dashboard-api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_token: token, email, password: "hunter2hunter2" }),
    });
    const cookie = registerRes.headers.get("set-cookie") ?? "";

    const logoutRes = await fetch(`${baseUrl}/dashboard-api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(204);

    const meRes = await fetch(`${baseUrl}/dashboard-api/me`, { headers: { Cookie: cookie } });
    expect(meRes.status).toBe(401);
  });
});
