import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tokenStore from "../../core/auth-vault/token-store.js";
import adapter from "./adapter.js";

const ctx = { traceId: "tr_test", customer: "test-customer", dryRun: false };
const BASE = "https://open.tiktokapis.com";
const MEDIA = "https://media.example.com/u/";

const connectedToken = {
  platform: "tiktok",
  customer: "test-customer",
  accessToken: "live-access",
  refreshToken: "live-refresh",
  accountId: "open-id-1",
  accountName: "サンプルサロン",
  obtainedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
};

const creatorInfo = {
  creator_avatar_url: "https://p16.example/avatar.jpg",
  creator_username: "sample_salon",
  creator_nickname: "サンプルサロン公式",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 600,
};

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}
const ok = (data: unknown) => jsonResponse(200, { data, error: { code: "ok", message: "", log_id: "L0" } });
const fail = (status: number, code: string, message = "msg") =>
  jsonResponse(status, { data: {}, error: { code, message, log_id: "LOG_X" } });

/** パスごとに応答を返すfetchモック。呼び出し履歴から送信ボディを取り出せる。 */
function mockTikTok(routes: Record<string, unknown>) {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    const path = url.replace(BASE, "");
    const res = routes[path];
    if (!res) throw new Error(`unexpected fetch: ${url}`);
    return res;
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    bodyOf(path: string) {
      const call = fetchMock.mock.calls.find(([u]) => u === `${BASE}${path}`);
      return call ? JSON.parse(String(call[1].body)) : undefined;
    },
  };
}

const videoArgs = { media_type: "video", video_url: `${MEDIA}a.mp4` };
const photoArgs = { media_type: "photo", photo_urls: [`${MEDIA}1.jpg`, `${MEDIA}2.jpg`], title: "新メニュー", description: "春の新作" };

describe("tiktok adapter (fixture)", () => {
  beforeEach(() => {
    process.env.TIKTOK_CLIENT_KEY = "ck";
    process.env.TIKTOK_CLIENT_SECRET = "cs";
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://mcp.example.com";
    process.env.OAUTH_STATE_SECRET = "state_secret";
    process.env.TIKTOK_MEDIA_URL_PREFIXES = `${MEDIA}, https://cdn.example.com/`;
    delete process.env.TIKTOK_CLIENT_AUDITED;
    vi.spyOn(tokenStore, "getOAuthToken").mockResolvedValue(connectedToken);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const k of ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "VAIXIO_PUBLIC_BASE_URL", "OAUTH_STATE_SECRET", "TIKTOK_MEDIA_URL_PREFIXES", "TIKTOK_CLIENT_AUDITED"]) {
      delete process.env[k];
    }
  });

  it("reports healthy when env vars are set, unhealthy otherwise", async () => {
    expect(await adapter.healthCheck()).toEqual({ platform: "tiktok", healthy: true });
    delete process.env.TIKTOK_CLIENT_KEY;
    const r = await adapter.healthCheck();
    expect(r.healthy).toBe(false);
    expect(r.detail).toContain("TIKTOK_CLIENT_KEY");
  });

  it("returns NOT_ALLOWED for an unknown tool", async () => {
    const result = await adapter.invoke("tiktok.does.not.exist", {}, ctx);
    expect(!result.ok && result.error.code).toBe("NOT_ALLOWED");
  });

  it.each([
    ["tiktok.creator.info", {}],
    ["tiktok.post.create", { mode: "inbox", ...videoArgs }],
    ["tiktok.post.create", { mode: "inbox", ...videoArgs, dry_run: true }],
    ["tiktok.post.status", { publish_id: "p1" }],
  ])("returns AUTH_EXPIRED with reconnect URL when not connected (%s)", async (tool, args) => {
    vi.spyOn(tokenStore, "getOAuthToken").mockResolvedValue(undefined);
    const result = await adapter.invoke(tool, args, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("AUTH_EXPIRED");
      expect(result.error.hint).toContain("/oauth/tiktok/start?customer=test-customer");
    }
  });

  it("tiktok.creator.info normalizes the creator info", async () => {
    const { bodyOf } = mockTikTok({ "/v2/post/publish/creator_info/query/": ok(creatorInfo) });
    const result = await adapter.invoke("tiktok.creator.info", {}, ctx);
    expect(result).toEqual({
      ok: true,
      data: {
        creatorUsername: "sample_salon",
        creatorNickname: "サンプルサロン公式",
        creatorAvatarUrl: "https://p16.example/avatar.jpg",
        privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
        commentDisabled: false,
        duetDisabled: true,
        stitchDisabled: false,
        maxVideoPostDurationSec: 600,
      },
    });
    expect(bodyOf("/v2/post/publish/creator_info/query/")).toEqual({});
  });

  it("tiktok.creator.info normalizes an error returned with HTTP 200", async () => {
    mockTikTok({ "/v2/post/publish/creator_info/query/": fail(200, "spam_risk_user_banned_from_posting") });
    const result = await adapter.invoke("tiktok.creator.info", {}, ctx);
    expect(!result.ok && result.error.code).toBe("NOT_ALLOWED");
  });

  describe("tiktok.post.create dry_run", () => {
    it("sends nothing and previews the replaced privacy_level", async () => {
      const { fetchMock } = mockTikTok({});
      const result = await adapter.invoke(
        "tiktok.post.create",
        { mode: "direct", ...videoArgs, title: "hi", privacy_level: "PUBLIC_TO_EVERYONE", dry_run: true },
        { ...ctx, dryRun: true },
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.ok).toBe(true);
      if (result.ok) {
        const data = result.data as Record<string, unknown>;
        expect(data.dry_run).toBe(true);
        expect(data.account_name).toBe("サンプルサロン");
        expect(data.privacy_level).toBe("SELF_ONLY");
        expect(data.notes).toEqual([expect.stringContaining("監査前")]);
        expect(data.would_post).toMatchObject({ endpoint: "/v2/post/publish/video/init/" });
      }
    });
  });

  describe("tiktok.post.create endpoints and bodies", () => {
    it("inbox × video → inbox/video/init with source_info only", async () => {
      const { bodyOf } = mockTikTok({ "/v2/post/publish/inbox/video/init/": ok({ publish_id: "v_inbox_1" }) });
      const result = await adapter.invoke("tiktok.post.create", { mode: "inbox", ...videoArgs }, ctx);
      expect(result).toEqual({
        ok: true,
        data: { publish_id: "v_inbox_1", mode: "inbox", media_type: "video", account_name: "サンプルサロン" },
      });
      expect(bodyOf("/v2/post/publish/inbox/video/init/")).toEqual({
        source_info: { source: "PULL_FROM_URL", video_url: `${MEDIA}a.mp4` },
      });
    });

    it("inbox × photo → content/init with MEDIA_UPLOAD", async () => {
      const { bodyOf } = mockTikTok({ "/v2/post/publish/content/init/": ok({ publish_id: "p_inbox_1" }) });
      const result = await adapter.invoke("tiktok.post.create", { mode: "inbox", ...photoArgs, photo_cover_index: 1 }, ctx);
      expect(result.ok && (result.data as { publish_id: string }).publish_id).toBe("p_inbox_1");
      expect(bodyOf("/v2/post/publish/content/init/")).toEqual({
        post_mode: "MEDIA_UPLOAD",
        media_type: "PHOTO",
        post_info: { title: "新メニュー", description: "春の新作" },
        source_info: { source: "PULL_FROM_URL", photo_images: photoArgs.photo_urls, photo_cover_index: 1 },
      });
    });

    it("direct × video (audited) → checks creator_info then video/init with post_info", async () => {
      process.env.TIKTOK_CLIENT_AUDITED = "true";
      const { bodyOf, fetchMock } = mockTikTok({
        "/v2/post/publish/creator_info/query/": ok(creatorInfo),
        "/v2/post/publish/video/init/": ok({ publish_id: "v_direct_1" }),
      });
      const result = await adapter.invoke(
        "tiktok.post.create",
        { mode: "direct", ...videoArgs, title: "#salon", privacy_level: "PUBLIC_TO_EVERYONE", disable_duet: true, brand_organic_toggle: true },
        ctx,
      );
      expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
        `${BASE}/v2/post/publish/creator_info/query/`,
        `${BASE}/v2/post/publish/video/init/`,
      ]);
      expect(result).toEqual({
        ok: true,
        data: { publish_id: "v_direct_1", mode: "direct", media_type: "video", account_name: "サンプルサロン公式", privacy_level: "PUBLIC_TO_EVERYONE" },
      });
      expect(bodyOf("/v2/post/publish/video/init/")).toEqual({
        post_info: {
          title: "#salon",
          privacy_level: "PUBLIC_TO_EVERYONE",
          disable_comment: false,
          disable_duet: true,
          disable_stitch: false,
          brand_content_toggle: false,
          brand_organic_toggle: true,
          is_aigc: false,
        },
        source_info: { source: "PULL_FROM_URL", video_url: `${MEDIA}a.mp4` },
      });
    });

    it("direct × photo (audited) → content/init with DIRECT_POST", async () => {
      process.env.TIKTOK_CLIENT_AUDITED = "true";
      const { bodyOf } = mockTikTok({
        "/v2/post/publish/creator_info/query/": ok(creatorInfo),
        "/v2/post/publish/content/init/": ok({ publish_id: "p_direct_1" }),
      });
      const result = await adapter.invoke("tiktok.post.create", { mode: "direct", ...photoArgs, privacy_level: "MUTUAL_FOLLOW_FRIENDS" }, ctx);
      expect(result.ok).toBe(true);
      expect(bodyOf("/v2/post/publish/content/init/")).toEqual({
        post_mode: "DIRECT_POST",
        media_type: "PHOTO",
        is_aigc: false,
        post_info: {
          title: "新メニュー",
          description: "春の新作",
          privacy_level: "MUTUAL_FOLLOW_FRIENDS",
          disable_comment: false,
          brand_content_toggle: false,
          brand_organic_toggle: false,
        },
        source_info: { source: "PULL_FROM_URL", photo_images: photoArgs.photo_urls, photo_cover_index: 0 },
      });
    });

    it("unaudited client: direct is replaced with SELF_ONLY and a note is returned", async () => {
      const { bodyOf } = mockTikTok({
        "/v2/post/publish/creator_info/query/": ok(creatorInfo),
        "/v2/post/publish/video/init/": ok({ publish_id: "v_direct_2" }),
      });
      const result = await adapter.invoke("tiktok.post.create", { mode: "direct", ...videoArgs, privacy_level: "PUBLIC_TO_EVERYONE" }, ctx);
      expect(bodyOf("/v2/post/publish/video/init/").post_info.privacy_level).toBe("SELF_ONLY");
      expect(result.ok).toBe(true);
      if (result.ok) {
        const data = result.data as Record<string, unknown>;
        expect(data.privacy_level).toBe("SELF_ONLY");
        expect(data.notes).toEqual(["VAIXIOのTikTokアプリが監査前のため、非公開(SELF_ONLY)で投稿しました"]);
      }
    });

    it("rejects a privacy_level the creator cannot choose", async () => {
      process.env.TIKTOK_CLIENT_AUDITED = "true";
      const { fetchMock } = mockTikTok({ "/v2/post/publish/creator_info/query/": ok(creatorInfo) });
      const result = await adapter.invoke("tiktok.post.create", { mode: "direct", ...videoArgs, privacy_level: "FOLLOWER_OF_CREATOR" }, ctx);
      expect(!result.ok && result.error.code).toBe("INVALID_INPUT");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("tiktok.post.create input validation", () => {
    it.each([
      ["direct without privacy_level", { mode: "direct", ...videoArgs }, "公開範囲"],
      [
        "brand_content_toggle with SELF_ONLY",
        { mode: "direct", ...videoArgs, privacy_level: "SELF_ONLY", brand_content_toggle: true },
        "PR",
      ],
      ["media url outside verified prefixes", { mode: "inbox", media_type: "video", video_url: "https://evil.example/a.mp4" }, "所有確認済み"],
      ["photo without photo_urls", { mode: "inbox", media_type: "photo" }, "photo_urls"],
      ["photo title over 90 chars", { mode: "inbox", ...photoArgs, title: "あ".repeat(91) }, "90文字"],
    ])("%s → INVALID_INPUT without calling TikTok", async (_name, args, hintPart) => {
      const { fetchMock } = mockTikTok({});
      const result = await adapter.invoke("tiktok.post.create", args, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_INPUT");
        expect(result.error.hint).toContain(hintPart);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("error normalization", () => {
    it.each([
      [401, "access_token_invalid", "AUTH_EXPIRED"],
      [401, "scope_not_authorized", "AUTH_EXPIRED"],
      [429, "rate_limit_exceeded", "RATE_LIMITED"],
      [403, "spam_risk_too_many_posts", "RATE_LIMITED"],
      [403, "reached_active_user_cap", "RATE_LIMITED"],
      [403, "unaudited_client_can_only_post_to_private_accounts", "NOT_ALLOWED"],
      [403, "spam_risk_user_banned_from_posting", "NOT_ALLOWED"],
      [403, "url_ownership_unverified", "INVALID_INPUT"],
      [400, "invalid_param", "INVALID_INPUT"],
      [503, "internal_error", "UPSTREAM_DOWN"],
      [418, "something_new", "UNKNOWN"],
    ])("%i %s → %s (log_id in message)", async (status, code, expected) => {
      mockTikTok({ "/v2/post/publish/inbox/video/init/": fail(status, code, "detail-msg") });
      const result = await adapter.invoke("tiktok.post.create", { mode: "inbox", ...videoArgs }, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(expected);
        expect(result.error.message).toContain("LOG_X");
        expect(result.error.retriable).toBe(expected === "RATE_LIMITED" || expected === "UPSTREAM_DOWN");
        if (expected === "AUTH_EXPIRED") expect(result.error.hint).toContain("/oauth/tiktok/start?customer=test-customer");
        if (code === "invalid_param") expect(result.error.hint).toContain("detail-msg");
      }
    });
  });

  describe("tiktok.post.status", () => {
    it("returns status, fail_reason and post ids", async () => {
      const { bodyOf } = mockTikTok({
        "/v2/post/publish/status/fetch/": ok({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: [7123456789] }),
      });
      const result = await adapter.invoke("tiktok.post.status", { publish_id: "v_pub_1" }, ctx);
      expect(result).toEqual({ ok: true, data: { publish_id: "v_pub_1", status: "PUBLISH_COMPLETE", post_ids: ["7123456789"] } });
      expect(bodyOf("/v2/post/publish/status/fetch/")).toEqual({ publish_id: "v_pub_1" });
    });

    it("returns FAILED with fail_reason", async () => {
      mockTikTok({ "/v2/post/publish/status/fetch/": ok({ status: "FAILED", fail_reason: "video_pull_failed" }) });
      const result = await adapter.invoke("tiktok.post.status", { publish_id: "v_pub_2" }, ctx);
      expect(result).toEqual({ ok: true, data: { publish_id: "v_pub_2", status: "FAILED", fail_reason: "video_pull_failed" } });
    });
  });
});
