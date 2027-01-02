import { getOAuthToken } from "../../core/auth-vault/token-store.js";
import * as repo from "../../core/db/repositories/ai-answer.js";
import { countDay, countMonth } from "../../core/db/repositories/ai-usage.js";
import type { CustomerRecord } from "../../core/db/repositories/customers.js";
import { listLineDestinations } from "../../core/db/repositories/line-destinations.js";
import { listLineSenders } from "../../core/db/repositories/line-settings.js";
import { DEFAULT_ANSWER_OPTIONS, MAX_ANSWER_SOURCES, MAX_KNOWLEDGE_CHARS } from "../../core/domain/ai-answer.js";
import { dayOf } from "../../core/domain/reservation.js";
import { loadLineConnection } from "../../core/registry/line-connection.js";
import { MAX_PER_DAY, MAX_PER_MONTH, USAGE } from "../answer/answer-service.js";
import { knowledgeOf } from "../answer/answer-sources.js";
import type { ReservationContext } from "../reservation/reservation-service.js";

/** 自動応答の画面に出す内容と、始められるかの確認（specs/line-ai-answer.md §12）。 */
export class AnswerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
  ) {
    super(code);
  }
}

export interface AnswerShop {
  customer: CustomerRecord;
  shopName: string | null;
  notion: boolean;
  reservation: boolean;
  ctx: ReservationContext;
}

export async function overview(shop: AnswerShop): Promise<Record<string, unknown>> {
  const { id, slug } = shop.customer;
  const today = dayOf(new Date());
  const [settings, sources, line, staff, forwarding, questions, paused, usedToday, usedMonth, notion] = await Promise.all([
    repo.findAnswerSettings(id),
    repo.listAnswerSources(id),
    loadLineConnection(slug),
    listLineSenders(id),
    forwardsMessages(id),
    repo.listUnanswered(id),
    repo.countPaused(id),
    countDay(id, today, USAGE),
    countMonth(id, today.slice(0, 7), USAGE),
    shop.notion ? getOAuthToken(slug, "notion") : undefined,
  ]);
  const options = settings?.options ?? DEFAULT_ANSWER_OPTIONS;
  return {
    lineConnected: line?.managedBy === "dashboard",
    aiReady: Boolean(process.env.ANTHROPIC_API_KEY),
    staffCount: staff.length,
    forwarding,
    enabled: settings?.enabled ?? false,
    options,
    sources: sources.map((s) => ({ id: s.id, kind: s.config.kind, url: s.config.kind === "sheet" ? s.config.url : null, name: s.name, content: s.content, syncedAt: s.syncedAt, error: s.error })),
    maxSources: MAX_ANSWER_SOURCES,
    chars: knowledgeOf(options, sources).length,
    maxChars: MAX_KNOWLEDGE_CHARS,
    questions,
    paused,
    usage: { today: usedToday, maxToday: MAX_PER_DAY, month: usedMonth, maxMonth: MAX_PER_MONTH },
    notion: shop.notion ? { connected: notion !== undefined } : null,
  };
}

const forwardsMessages = async (customerId: string): Promise<boolean> => (await listLineDestinations(customerId)).some((d) => d.enabled && d.kinds.includes("message"));

/** 始めるのに足りないものを、1つずつ伝える。 */
export async function requireReady(shop: AnswerShop, knowledge: string, forwardingChecked: boolean): Promise<void> {
  const need = (ok: boolean, detail: string): void => {
    if (!ok) throw new AnswerError(409, "ANSWER_PROBLEM", detail);
  };
  need((await loadLineConnection(shop.customer.slug))?.managedBy === "dashboard", "先に「LINE設定」で、お店のLINE公式アカウントを連携してください");
  need(Boolean(process.env.ANTHROPIC_API_KEY), "AIの準備がまだできていません。担当者にお問い合わせください");
  need(knowledge !== "", "先に、質問と答えか、読み込む資料を登録してください");
  need(forwardingChecked || !(await forwardsMessages(shop.customer.id)), "「ほかのサービスへの転送」の確認にチェックを付けてください");
}
