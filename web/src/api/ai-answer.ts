import { translateApiError } from "../lib/errorMessages";
import { ApiError, request } from "./client";

/** AIの自動応答のAPI（specs/line-ai-answer.md §12）。 */
export interface AnswerOptions {
  tone: "polite" | "friendly";
  notifyStaff: boolean;
  qa: Array<{ question: string; answer: string }>;
}

export interface AnswerSource {
  id: string;
  kind: "sheet" | "notion";
  url: string | null;
  name: string;
  /** AIに渡す内容 */
  content: string;
  syncedAt: string;
  error: string | null;
}

export type AnswerSourceConfig = { kind: "sheet"; url: string } | { kind: "notion"; sourceId: string; columnIds: string[] };

export interface AnswerOverview {
  lineConnected: boolean;
  aiReady: boolean;
  staffCount: number;
  /** お客様のメッセージを、ほかのサービスへ転送している */
  forwarding: boolean;
  enabled: boolean;
  options: AnswerOptions;
  sources: AnswerSource[];
  maxSources: number;
  chars: number;
  maxChars: number;
  questions: Array<{ id: string; question: string; createdAt: string }>;
  paused: number;
  usage: { today: number; maxToday: number; month: number; maxMonth: number };
  /** 契約に含まれなければ null */
  notion: { connected: boolean } | null;
}

export interface TryResult {
  kindText: string;
  /** お客様に届く文章。返事をしない時は null */
  message: string | null;
}

const BASE = "/ai-answer";
const post = <T>(path: string, body?: unknown): Promise<T> => request(`${BASE}${path}`, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });

export const fetchAnswer = (): Promise<AnswerOverview> => request(BASE);
export const saveAnswer = (enabled: boolean, options: AnswerOptions, forwardingChecked: boolean): Promise<AnswerOverview> =>
  request(BASE, { method: "PUT", body: JSON.stringify({ enabled, options, forwardingChecked }) });
export const addSource = (config: AnswerSourceConfig): Promise<AnswerOverview> => post("/sources", { config });
export const syncSources = (): Promise<AnswerOverview> => post("/sources/sync");
export const removeSource = (id: string): Promise<AnswerOverview> => request(`${BASE}/sources/${encodeURIComponent(id)}`, { method: "DELETE" });
export const tryAnswer = (question: string): Promise<TryResult> => post("/try", { question });
export const removeQuestion = (id: string): Promise<AnswerOverview> => request(`${BASE}/questions/${encodeURIComponent(id)}`, { method: "DELETE" });
export const resumeAnswers = (): Promise<AnswerOverview> => post("/resume");
export const fetchNotionTables = (): Promise<{ sources: Array<{ id: string; name: string }> }> => request(`${BASE}/notion/sources`);
export const fetchNotionTable = (id: string): Promise<{ id: string; name: string; columns: Array<{ id: string; name: string }> }> =>
  request(`${BASE}/notion/sources/${encodeURIComponent(id)}`);

export function describeAnswerError(err: unknown): string {
  if (!(err instanceof ApiError)) return translateApiError("ANSWER_UNAVAILABLE");
  return err.detail?.message ?? translateApiError(err.code);
}
