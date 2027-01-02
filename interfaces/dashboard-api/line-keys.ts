import type { Express, RequestHandler, Response } from "express";
import { z } from "zod";
import type { CustomerRecord } from "../../core/db/repositories/customers.js";
import { loadLineConnection, resolveLineAccessToken } from "../../core/registry/line-connection.js";
import { verifyPassword } from "../../core/security/password.js";
import { log } from "../../core/telemetry/logger.js";
import * as line from "../line/line-api.js";
import { LineSettingsError } from "./line-errors.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** 登録したLINEのIDとキーの確認（specs/dashboard-line-settings.md §7）。全体を返すのはパスワードの再入力が通った時だけ。 */
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const RevealBody = z.object({ password: z.string().min(1).max(200) });

type Handler<C> = (ctx: C, req: AuthedRequest, res: Response) => Promise<void>;

/** 見分けるための末尾4文字。短い値は、大半が見えてしまうので出さない。 */
export function hintOf(value: string): string {
  return value.length >= 16 ? value.slice(-4) : "";
}

interface Keys {
  channelSecret: string;
  /** トークンを自動で発行する方式では null（見せるものが無い） */
  accessToken: string | null;
}

async function loadKeys(customer: CustomerRecord): Promise<{ keys: Keys; channelId?: string }> {
  const connection = await loadLineConnection(customer.slug);
  // 従来方式（config.yaml）のキーは運用者が管理しているので出さない。
  if (connection?.managedBy !== "dashboard") throw new LineSettingsError("LINE_NOT_CONNECTED");
  const { channelId } = connection;
  const accessToken = channelId ? null : await resolveLineAccessToken(customer.slug);
  return { keys: { channelSecret: connection.channelSecret(), accessToken }, channelId };
}

/** 表示用のID。LINEに問い合わせできなければ undefined のまま返す。 */
async function loadIds(slug: string, known?: string): Promise<{ basicId?: string; channelId?: string }> {
  const token = await resolveLineAccessToken(slug).catch(() => undefined);
  if (!token) return { channelId: known };
  const [basicId, channelId] = await Promise.all([line.getBasicId(token), known ?? line.getChannelId(token)]);
  return { basicId, channelId };
}

/** 同じセッションからパスワードを総当たりされないための回数制限。確認の前に数え、通ったら消す。 */
function createAttemptLimiter(): { take(userId: string): boolean; clear(userId: string): void } {
  const attempts = new Map<string, { count: number; resetAt: number }>();
  return {
    take(userId) {
      const now = Date.now();
      const current = attempts.get(userId);
      const entry = current && current.resetAt > now ? current : { count: 0, resetAt: now + WINDOW_MS };
      if (entry.count >= MAX_ATTEMPTS) return false;
      attempts.set(userId, { ...entry, count: entry.count + 1 });
      return true;
    },
    clear: (userId) => void attempts.delete(userId),
  };
}

export function mountLineKeys<C extends { customer: CustomerRecord }>(app: Express, route: (handler: Handler<C>) => RequestHandler): void {
  const limiter = createAttemptLimiter();

  app.get(
    "/dashboard-api/line/keys",
    requireAuth,
    route(async ({ customer }, req, res) => {
      const { keys, channelId: known } = await loadKeys(customer);
      const { basicId, channelId } = await loadIds(customer.slug, known);
      res.set("Cache-Control", "no-store").json({
        customerId: customer.slug,
        basicId: basicId ?? null,
        channelId: channelId ?? null,
        channelSecretHint: hintOf(keys.channelSecret),
        accessTokenHint: keys.accessToken === null ? null : hintOf(keys.accessToken),
        canReveal: Boolean(req.dashboardUser.passwordHash),
      });
    }),
  );

  app.post(
    "/dashboard-api/line/keys/reveal",
    requireAuth,
    route(async ({ customer }, req, res) => {
      const body = RevealBody.safeParse(req.body);
      if (!body.success) throw new LineSettingsError("INVALID_INPUT", "パスワードを入力してください");
      const { id: userId, passwordHash } = req.dashboardUser;
      if (!passwordHash) throw new LineSettingsError("LINE_PASSWORD_UNSET");
      if (!limiter.take(userId)) throw new LineSettingsError("LINE_REVEAL_LIMIT");
      const record = (phase: string) => log({ trace_id: "line_settings", customer: customer.slug, phase, message: `dashboard_user=${userId}` });
      if (!(await verifyPassword(body.data.password, passwordHash))) {
        await record("line_keys_reveal_refused");
        throw new LineSettingsError("LINE_PASSWORD_WRONG");
      }
      limiter.clear(userId);
      const { keys } = await loadKeys(customer);
      // 記録できない時は見せない（誰がいつ見たかを必ず残す）。
      await record("line_keys_revealed");
      res.set("Cache-Control", "no-store").json(keys);
    }),
  );
}
