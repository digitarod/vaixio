import type { AuthUser } from "../../auth/AuthContext";

export interface MenuItem {
  to: string;
  label: string;
  /** このパスを開いている時も、選択中として表示する */
  also?: string[];
}

export interface MenuGroup {
  label: string;
  items: MenuItem[];
}

/**
 * 「投稿先」に変える予定の名前。TikTokの審査の案内が「連携サービス」で書かれているため、
 * 審査の結果が出るまで変えない（specs/api-settings.md §4）。
 */
export const CONNECTIONS_LABEL = "連携サービス";

/** スマホで画面の下に常に出す3つ。ほかは「メニュー」の中に並べる。 */
export const MOBILE_TABS = ["/post", "/connections", "/audit"];

/** どこから頼み（インプット）、どこへ届き（アウトプット）、どうなったか（記録）の順に並べる。 */
export function menuFor(user: AuthUser | null): MenuGroup[] {
  return [
    {
      label: "インプット",
      items: [
        { to: "/post", label: "投稿" },
        ...(user?.lineAvailable ? [{ to: "/chat", label: "チャット設定", also: ["/line", "/reservation", "/ai-answer"] }] : []),
        { to: "/api-settings", label: "API設定" },
      ],
    },
    { label: "アウトプット", items: [{ to: "/connections", label: CONNECTIONS_LABEL }] },
    { label: "記録", items: [{ to: "/audit", label: "実行履歴" }] },
    ...(user?.isAdmin ? [{ label: "運営", items: [{ to: "/admin", label: "管理者" }] }] : []),
  ];
}
