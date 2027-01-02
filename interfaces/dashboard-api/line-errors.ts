/** ダッシュボードのLINE設定APIのエラー（specs/dashboard-line-settings.md §5、specs/line-webhook-forwarding.md §6）。 */
export type LineSettingsErrorCode =
  | "LINE_KEYS_INVALID"
  | "LINE_WEBHOOK_UNREACHABLE"
  | "LINE_WEBHOOK_IN_USE"
  | "LINE_ACCOUNT_DIFFERENT"
  | "LINE_NOT_CONNECTED"
  | "LINE_UNAVAILABLE"
  | "LINE_PASSWORD_WRONG"
  | "LINE_PASSWORD_UNSET"
  | "LINE_REVEAL_LIMIT"
  | "LINE_FORWARD_URL_INVALID"
  | "LINE_FORWARD_LIMIT"
  | "LINE_FORWARD_DUPLICATE"
  | "LINE_FORWARD_NOT_FOUND"
  | "INVALID_INPUT"
  | "NOT_ALLOWED";

export class LineSettingsError extends Error {
  constructor(readonly code: LineSettingsErrorCode, message?: string) {
    super(message ?? code);
    this.name = "LineSettingsError";
  }
}
