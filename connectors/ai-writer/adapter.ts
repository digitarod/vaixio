import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, HealthStatus } from "../../core/ports/connector.js";
import { AnswerArgs, suggestAnswer } from "./answer.js";
import { ReviewReplyArgs, suggestReviewReply } from "./review-reply.js";

/**
 * 文章の案をAIで作るコネクタ（specs/review-reply.md §4、specs/line-ai-answer.md §4）。案を返すだけで、投稿や設定の変更はしない。
 * 鍵は全店共通で、運用者が環境変数 ANTHROPIC_API_KEY に置く。
 */
const adapter: Connector = {
  async invoke(toolName: string, args: unknown): Promise<ToolInvocationResult> {
    switch (toolName) {
      case "ai_writer.review_reply.suggest":
        return suggestReviewReply(ReviewReplyArgs.parse(args));
      case "ai_writer.answer.suggest":
        return suggestAnswer(AnswerArgs.parse(args));
      default:
        return {
          ok: false,
          error: {
            code: "NOT_ALLOWED",
            message: `unknown tool: ${toolName}`,
            retriable: false,
            hint: "manifest.json の tools 一覧を確認してください",
          },
        };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    return process.env.ANTHROPIC_API_KEY
      ? { platform: "ai_writer", healthy: true }
      : { platform: "ai_writer", healthy: false, detail: "未設定の環境変数: ANTHROPIC_API_KEY" };
  },
};

export default adapter;
