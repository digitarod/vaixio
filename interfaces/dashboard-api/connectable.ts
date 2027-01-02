/** ダッシュボードの連携ボタン（OAuth）があるサービス。値はツール名の先頭と同じ。 */
const OAUTH_PLATFORMS = ["instagram", "facebook_page", "google_business_profile", "tiktok", "google_calendar", "notion"];

/** 契約（allowed_tools）に含まれるサービスだけを返す。使えないサービスの連携ボタンを出さないため。 */
export function connectablePlatforms(allowedTools: readonly string[]): string[] {
  return OAUTH_PLATFORMS.filter((platform) => allowedTools.some((tool) => tool.startsWith(`${platform}.`)));
}
