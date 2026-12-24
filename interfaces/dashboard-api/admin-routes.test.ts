import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../core/db/client.js";
import { upsertCustomer } from "../../core/db/repositories/customers.js";
import { createDashboardInvite } from "../../core/db/repositories/dashboard-invites.js";
import { setDashboardUserAdmin } from "../../core/db/repositories/dashboard-users.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { log } from "../../core/telemetry/logger.js";
import { mountDashboardAdmin } from "./admin-routes.js";
import { mountDashboardApi } from "./mount.js";

vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));
vi.mock("../../core/auth-vault/token-store.js", () => ({ listOAuthTokens: vi.fn(async () => []) }));

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;
const PASSWORD = "hunter2hunter2";
const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

runIfDb("admin API（specs/admin-console.md）", () => {
  let server: Server;
  let baseUrl: string;
  let admin: string;
  let member: string;
  let configShopId: string;

  const call = (method: string, path: string, cookie = "", body?: unknown) =>
    fetch(`${baseUrl}/dashboard-api${path}`, {
      method,
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const register = async (token: string, email: string) => {
    const res = await call("POST", "/auth/register", "", { invite_token: token, email, password: PASSWORD });
    return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  const json = async (res: Response) => (await res.json()) as Record<string, unknown>;
  const list = async () => (await json(await call("GET", "/admin/customers", admin))).customers as Array<Record<string, unknown>>;
  const find = async (id: string) => (await list()).find((c) => c.id === id)!;
  const create = async (features = ["instagram", "line"]) => {
    const res = await call("POST", "/admin/customers", admin, { name: "テスト商店", features });
    expect(res.status).toBe(201);
    return (await json(res)).id as string;
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    mountDashboardApi(app);
    mountDashboardAdmin(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;

    const shop = await upsertCustomer(unique("admin-api"), "設定ファイルの店");
    configShopId = shop.id;
    const email = `${unique("boss")}@example.com`;
    admin = (await register((await createDashboardInvite(shop.id)).token, email)).cookie;
    member = (await register((await createDashboardInvite(shop.id)).token, `${unique("member")}@example.com`)).cookie;
    expect(await setDashboardUserAdmin(email, true)).toBe(true);
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  });

  it("is invisible to non-admins on every route", async () => {
    const id = await create();
    const routes: Array<[string, string]> = [
      ["GET", "/admin/customers"],
      ["POST", "/admin/customers"],
      ["PATCH", `/admin/customers/${id}`],
      ["POST", `/admin/customers/${id}/suspend`],
      ["POST", `/admin/customers/${id}/resume`],
      ["POST", `/admin/customers/${id}/invites`],
      ["DELETE", `/admin/invites/${id}`],
    ];
    for (const [method, path] of routes) {
      const body = method === "GET" ? undefined : { name: "x", features: ["instagram"] };
      expect((await call(method, path, "", body)).status, `${method} ${path}`).toBe(401);
      expect((await call(method, path, member, body)).status, `${method} ${path}`).toBe(404);
    }
    expect((await find(id)).name).toBe("テスト商店");
    expect(await (await call("GET", "/me", member)).json()).toMatchObject({ isAdmin: false });
    expect(await (await call("GET", "/me", admin)).json()).toMatchObject({ isAdmin: true });
  });

  it("adds a shop whose config allows exactly the chosen features, and applies changes immediately", async () => {
    const id = await create();
    const shop = await find(id);
    expect(shop).toMatchObject({ managedBy: "dashboard", features: ["instagram", "line"], suspended: false, own: false });
    expect(shop.slug).toMatch(/^c-[a-z0-9]{8}$/);
    const config = await loadCustomerConfig(shop.slug as string);
    expect(config).toMatchObject({ display_name: "テスト商店", audit: true, confirm_policy: { destructive: "dry_run_first" } });
    expect(config?.allowed_tools.sort()).toEqual(["instagram.post.create", "line.content.save", "line.message.reply", "line.message.send"]);

    expect((await call("PATCH", `/admin/customers/${id}`, admin, { name: "新店名", features: ["facebook_page"] })).status).toBe(204);
    expect(await loadCustomerConfig(shop.slug as string)).toMatchObject({ display_name: "新店名", allowed_tools: ["facebook_page.post.create"] });
  });

  it("rejects invalid input", async () => {
    for (const body of [{}, { name: " ", features: ["instagram"] }, { name: "a", features: [] }, { name: "a", features: ["vaixio.replay"] }, { name: "a", features: ["line"] }]) {
      expect((await call("POST", "/admin/customers", admin, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await call("PATCH", "/admin/customers/not-a-uuid", admin, {})).status).toBe(404);
  });

  it("issues, lists and cancels invites without logging the token", async () => {
    const id = await create();
    const issue = async () => (await (await call("POST", `/admin/customers/${id}/invites`, admin)).json()) as { token: string };
    const used = await issue();
    const cancelled = await issue();
    expect((await register(used.token, `${unique("owner")}@example.com`)).status).toBe(201);

    const shop = await find(id);
    expect(shop.users).toHaveLength(1);
    expect(shop.invites).toHaveLength(1);
    const inviteId = (shop.invites as Array<{ id: string }>)[0].id;
    expect((await call("DELETE", `/admin/invites/${inviteId}`, admin)).status).toBe(204);
    expect((await call("DELETE", `/admin/invites/${inviteId}`, admin)).status).toBe(404);
    expect((await register(cancelled.token, `${unique("late")}@example.com`)).status).toBe(404);

    const logged = JSON.stringify(vi.mocked(log).mock.calls);
    expect(logged).toContain("admin_invite_created");
    expect(logged).not.toContain(used.token);
    expect(JSON.stringify(shop)).not.toContain(used.token);
  });

  it("suspends a shop: sessions, login, config and invites all stop, and resume restores them", async () => {
    const id = await create();
    const slug = (await find(id)).slug as string;
    const invite = async () => call("POST", `/admin/customers/${id}/invites`, admin);
    const email = `${unique("shop")}@example.com`;
    const { cookie } = await register((await json(await invite())).token as string, email);
    const pending = (await json(await invite())).token as string;
    const login = () => call("POST", "/auth/login", "", { email, password: PASSWORD });

    expect((await call("POST", `/admin/customers/${id}/suspend`, admin)).status).toBe(204);
    expect((await call("GET", "/me", cookie)).status).toBe(401);
    const refused = await login();
    expect([refused.status, await refused.json()]).toEqual([403, { error: "CUSTOMER_SUSPENDED" }]);
    expect((await call("POST", "/auth/login", "", { email, password: "wrong-password" })).status).toBe(401);
    expect(await loadCustomerConfig(slug)).toBeUndefined();
    expect((await invite()).status).toBe(409);

    expect((await call("POST", `/admin/customers/${id}/resume`, admin)).status).toBe(204);
    expect((await login()).status).toBe(200);
    expect(await loadCustomerConfig(slug)).toBeDefined();
    expect((await register(pending, `${unique("pending")}@example.com`)).status).toBe(404);
  });

  it("only allows inviting for config-file shops, not editing or suspending", async () => {
    expect(await find(configShopId)).toMatchObject({ managedBy: "config", own: true });
    expect((await call("PATCH", `/admin/customers/${configShopId}`, admin, { name: "x", features: ["instagram"] })).status).toBe(409);
    expect((await call("POST", `/admin/customers/${configShopId}/suspend`, admin)).status).toBe(409);
    expect((await call("POST", `/admin/customers/${configShopId}/invites`, admin)).status).toBe(201);
  });

  it("does not let an admin suspend their own shop", async () => {
    const id = await create();
    const email = `${unique("self")}@example.com`;
    const { cookie } = await register((await json(await call("POST", `/admin/customers/${id}/invites`, admin))).token as string, email);
    await setDashboardUserAdmin(email, true);
    const res = await call("POST", `/admin/customers/${id}/suspend`, cookie);
    expect([res.status, await res.json()]).toEqual([409, { error: "OWN_CUSTOMER" }]);
  });
});
