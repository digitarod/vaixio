import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import express from "express";
import { loadConnectors } from "../../core/registry/index.js";
import { preloadAllCustomerConfigs } from "../../core/registry/customer-config.js";
import { Router } from "../../core/router/index.js";
import { mountDashboardAdmin } from "../dashboard-api/admin-routes.js";
import { mountDashboardApiTokens } from "../dashboard-api/api-token-routes.js";
import { mountDashboardApi } from "../dashboard-api/mount.js";
import { mountDashboardLine } from "../dashboard-api/line-routes.js";
import { mountDashboardAnswer } from "../dashboard-api/answer-routes.js";
import { mountDashboardReservation } from "../dashboard-api/reservation-routes.js";
import { mountDashboardPhotos } from "../dashboard-api/photo-routes.js";
import { mountDashboardVideos } from "../dashboard-api/video-routes.js";
import { mountDashboardTools } from "../dashboard-api/tool-routes.js";
import { mountGoogleAuth } from "../dashboard-api/google-auth.js";
import { mountConnectGuard } from "../oauth/connect-guard.js";
import { mountInstagramOAuth } from "../oauth/instagram-connect.js";
import { startInstagramTokenRefreshJob } from "../oauth/instagram-refresh-job.js";
import { mountGoogleBusinessProfileOAuth } from "../oauth/google-business-profile-connect.js";
import { mountGoogleCalendarOAuth } from "../oauth/google-calendar-connect.js";
import { mountNotionOAuth } from "../oauth/notion-connect.js";
import { mountFacebookPageOAuth } from "../oauth/facebook-page-connect.js";
import { mountTikTokOAuth } from "../oauth/tiktok-connect.js";
import { startScheduledPostsJob } from "../scheduler/scheduled-posts-job.js";
import { startMediaCleanupJob } from "../scheduler/media-cleanup-job.js";
import { startAnswerJob } from "../scheduler/answer-job.js";
import { startReservationJob } from "../scheduler/reservation-job.js";
import { startReservationNotionJob } from "../scheduler/reservation-notion-job.js";
import { startReviewNoticeJob } from "../scheduler/review-notice-job.js";
import { mountMedia } from "../media/mount.js";
import { mountLineWebhook } from "../webhooks/line-webhook.js";
import { mountRest } from "../rest/mount.js";
import { mountDashboardWeb } from "./mount-dashboard-web.js";
import { mountMcp } from "./mount.js";
import { parseAllowedHosts } from "./parse-allowed-hosts.js";

/**
 * エントリーポイント。§2の主入口(MCP)・副入口(REST)・OAuth連携用Webフローを同一プロセスで起動する。
 * 実体は interfaces/mcp/mount.ts, interfaces/rest/mount.ts, interfaces/oauth/*（§10: 仕様変化はここに隔離）。
 */
async function main(): Promise<void> {
  await preloadAllCustomerConfigs();
  const connectors = await loadConnectors();
  const router = new Router(connectors);

  const host = process.env.VAIXIO_HOST ?? "127.0.0.1";
  const app = createMcpExpressApp({ host, allowedHosts: parseAllowedHosts(process.env.VAIXIO_ALLOWED_HOSTS) });

  mountMcp(app, router);
  mountRest(app, router);
  // 各プラットフォームのstart/callbackより必ず前に置く（specs/customer-access.md §2）。
  mountConnectGuard(app);
  mountInstagramOAuth(app);
  mountGoogleBusinessProfileOAuth(app);
  mountGoogleCalendarOAuth(app);
  mountNotionOAuth(app);
  mountFacebookPageOAuth(app);
  mountTikTokOAuth(app);
  mountDashboardApi(app);
  mountDashboardAdmin(app);
  mountDashboardApiTokens(app);
  mountDashboardTools(app, router);
  mountDashboardLine(app, router);
  mountDashboardReservation(app, router);
  mountDashboardAnswer(app, router);
  mountDashboardPhotos(app, router);
  mountDashboardVideos(app, router);
  mountGoogleAuth(app);
  mountMedia(app);
  mountDashboardWeb(app);
  startInstagramTokenRefreshJob();
  startScheduledPostsJob(router);
  startMediaCleanupJob();
  startReviewNoticeJob(router);
  startReservationJob(router);
  startReservationNotionJob(router);
  startAnswerJob(router);

  // LINE Webhookは署名検証に生のボディが要るため、express.json() が全体にかかった app より前段で受ける
  // （specs/line-image-crosspost.md §2）。それ以外のリクエストはそのまま app に渡す。
  const root = express();
  mountLineWebhook(root, router);
  root.use(app);

  const port = Number(process.env.PORT ?? 3000);
  root.listen(port, host);
}

main().catch((err) => {
  process.stderr.write(`vaixio server failed to start: ${String(err)}\n`);
  process.exit(1);
});
