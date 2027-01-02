import type { CustomerRecord } from "../../core/db/repositories/customers.js";
import { setReviewNotice as saveReviewNotice } from "../../core/db/repositories/google-reviews.js";
import { findLineSettings } from "../../core/db/repositories/line-settings.js";
import { LineSettingsError } from "./line-errors.js";
import { type Availability, logChange, requireConnected } from "./line-service.js";

/** 新しい口コミの通知（specs/review-reply.md §2）。オンにした時より後に書かれた口コミだけを知らせる。 */
export async function setReviewNotice(
  customer: CustomerRecord,
  enabled: boolean,
  availability: Availability,
  now = new Date(),
): Promise<void> {
  await requireConnected(customer);
  if (!availability.reviews) throw new LineSettingsError("NOT_ALLOWED");
  const settings = await findLineSettings(customer.slug);
  if (enabled && !settings?.googleLocation) throw new LineSettingsError("INVALID_INPUT", "先に「投稿先」でGoogleの店舗を選んで保存してください");
  if (enabled === Boolean(settings?.reviewNotifySince)) return;
  await saveReviewNotice(customer.id, enabled ? now : null);
  await logChange(customer.slug, enabled ? "line_review_notice_on" : "line_review_notice_off");
}
