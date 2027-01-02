import type { CustomerFeature } from "../domain/schemas.js";

/** 画面で追加したお店に許可する「機能」とツールの対応（specs/admin-console.md §3）。 */
const FEATURE_TOOLS: Record<CustomerFeature, readonly string[]> = {
  instagram: ["instagram.post.create"],
  google_business_profile: [
    "google_business_profile.location.list",
    "google_business_profile.review.list",
    "google_business_profile.review.reply",
    "google_business_profile.post.create",
    "google_business_profile.photo.add",
  ],
  facebook_page: ["facebook_page.post.create"],
  tiktok: ["tiktok.creator.info", "tiktok.post.create", "tiktok.post.status"],
  line: ["line.content.save", "line.message.reply", "line.message.send"],
  review_reply: ["ai_writer.review_reply.suggest"],
  reservation: ["google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete"],
  notion: ["notion.source.list", "notion.source.get", "notion.row.query", "notion.row.save"],
  ai_answer: ["ai_writer.answer.suggest", "google_sheets.sheet.read"],
  schedule: ["vaixio.post.schedule", "vaixio.post.schedule.list", "vaixio.post.schedule.cancel"],
};

export function toolsForFeatures(features: readonly CustomerFeature[]): string[] {
  return features.flatMap((feature) => FEATURE_TOOLS[feature]);
}
