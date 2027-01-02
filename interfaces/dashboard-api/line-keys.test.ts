import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../../core/security/password.js";

const SECRET = "0123456789abcdef-secret-WXYZ";
const TOKEN = "long-lived-access-token-/9Z=";
const PASSWORD = "hunter2hunter2";

const state = vi.hoisted(() => ({ managedBy: "dashboard", channelId: undefined as string | undefined, tokenFails: false, passwordHash: null as string | null, logs: [] as Array<{ phase: string; message?: string }>, logFails: false }));
vi.mock("../../core/registry/line-connection.js", () => ({
  loadLineConnection: async () => (state.managedBy === "none" ? undefined : { managedBy: state.managedBy, channelId: state.channelId, allowedSenders: [], channelSecret: () => SECRET }),
  resolveLineAccessToken: async () => {
    if (state.tokenFails) throw new Error("token");
    return TOKEN;
  },
}));
vi.mock("../../core/db/repositories/customers.js", () => ({ findCustomerById: async (id: string) => ({ id, slug: "c-test" }) }));
vi.mock("./auth-service.js", () => ({
  resolveSession: async (id: string) => (id.startsWith("u") ? { id, customerId: "c1", email: "a@example.com", passwordHash: state.passwordHash } : undefined),
}));
vi.mock("../../core/telemetry/logger.js", () => ({
  log: async (entry: { phase: string }) => {
    if (state.logFails && entry.phase === "line_keys_revealed") throw new Error("disk full");
    state.logs.push(entry);
  },
}));

import type { Router } from "../../core/router/index.js";
import { hintOf } from "./line-keys.js";
import { mountDashboardLine } from "./line-routes.js";

describe("LINEのIDとキーの確認", () => {
  const realFetch = globalThis.fetch;
  let server: Server;
  let origin: string;
  let allowedTools: string[];
  let lineDown: boolean;

  const call = async (method: string, path: string, body?: unknown, session = "u1") => {
    const res = await realFetch(`${origin}/dashboard-api/line/keys${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: `dashboard_session=${session}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, cache: res.headers.get("cache-control"), text: await res.text() };
  };
  const reveal = (password: string, session?: string) => call("POST", "/reveal", { password }, session);

  beforeEach(async () => {
    Object.assign(state, { managedBy: "dashboard", channelId: undefined, tokenFails: false, passwordHash: await hashPassword(PASSWORD), logs: [], logFails: false });
    allowedTools = ["line.content.save", "line.message.reply", "line.message.send"];
    lineDown = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (lineDown) throw new Error("network");
      if (url.endsWith("/v2/oauth/verify")) {
        expect(String(init?.body)).toBe(new URLSearchParams({ access_token: TOKEN }).toString());
        return Response.json({ client_id: "1234567890", expires_in: 1, scope: "" });
      }
      return Response.json({ displayName: "テスト店", basicId: "@123abcde" });
    });
    const app = express();
    app.use(express.json());
    mountDashboardLine(app, { getCatalogFor: async () => allowedTools.map((name) => ({ definition: { name } })) } as unknown as Router);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    expect(JSON.stringify(state.logs)).not.toContain(SECRET);
    expect(JSON.stringify(state.logs)).not.toContain(TOKEN);
    await new Promise((resolve) => server.close(resolve));
  });

  it("IDはそのまま、キーは末尾4文字だけを返す", async () => {
    const res = await call("GET", "");
    expect(JSON.parse(res.text)).toEqual({
      customerId: "c-test", basicId: "@123abcde", channelId: "1234567890", channelSecretHint: "WXYZ", accessTokenHint: "/9Z=", canReveal: true,
    });
    expect(res.cache).toBe("no-store");
    expect(hintOf("short-key")).toBe("");
  });

  it("LINEに問い合わせできなくても、IDを空にして末尾は返す", async () => {
    lineDown = true;
    expect(JSON.parse((await call("GET", "")).text)).toMatchObject({ basicId: null, channelId: null, channelSecretHint: "WXYZ" });
  });

  it("パスワードが合う時だけ全体を返し、誰が見たかを残す", async () => {
    const wrong = await reveal("wrong-password");
    expect([wrong.status, wrong.text]).toEqual([403, '{"error":"LINE_PASSWORD_WRONG"}']);
    const ok = await reveal(PASSWORD);
    expect(JSON.parse(ok.text)).toEqual({ channelSecret: SECRET, accessToken: TOKEN });
    expect(ok.cache).toBe("no-store");
    expect(state.logs.map((l) => [l.phase, l.message])).toEqual([
      ["line_keys_reveal_refused", "dashboard_user=u1"],
      ["line_keys_revealed", "dashboard_user=u1"],
    ]);
  });

  it("トークンを自動で発行するお店では、保存したIDを出し、トークンは出さない", async () => {
    state.channelId = "1650000000";
    expect(JSON.parse((await call("GET", "")).text)).toMatchObject({ basicId: "@123abcde", channelId: "1650000000", channelSecretHint: "WXYZ", accessTokenHint: null });
    state.tokenFails = true; // LINE側で発行できなくても、確認と表示はできる
    expect(JSON.parse((await call("GET", "")).text)).toMatchObject({ basicId: null, channelId: "1650000000", channelSecretHint: "WXYZ" });
    expect(JSON.parse((await reveal(PASSWORD)).text)).toEqual({ channelSecret: SECRET, accessToken: null });
  });

  it("5回失敗すると正しいパスワードでも止め、ほかの人は止めない", async () => {
    await Promise.all(Array.from({ length: 5 }, () => reveal("wrong-password")));
    expect((await reveal(PASSWORD)).status).toBe(429);
    expect((await reveal(PASSWORD, "u2")).status).toBe(200);
  });

  it("記録できない時は見せない", async () => {
    state.logFails = true;
    const res = await reveal(PASSWORD);
    expect(res.status).toBe(503);
    expect(res.text).not.toContain(SECRET);
  });

  it("パスワードの無いアカウントは末尾まで", async () => {
    state.passwordHash = null;
    expect(JSON.parse((await call("GET", "")).text).canReveal).toBe(false);
    expect((await reveal(PASSWORD)).status).toBe(409);
  });

  it("未ログイン・契約外・運用者が管理するキーでは何も返さない", async () => {
    expect((await reveal(PASSWORD, "bad")).status).toBe(401);
    for (const managedBy of ["config", "none"]) {
      state.managedBy = managedBy;
      expect((await call("GET", "")).status).toBe(409);
      const res = await reveal(PASSWORD);
      expect([res.status, res.text]).toEqual([409, '{"error":"LINE_NOT_CONNECTED"}']);
    }
    allowedTools = [];
    expect((await call("GET", "")).status).toBe(403);
  });
});
