import type { AuthUser } from "../../auth/AuthContext";

export interface MenuItem {
  to: string;
  label: string;
  /** このパスを開いている時も、選択中として表示する */
  also?: string;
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

/** どこから頼み（入口）、どこへ届き（出口）、どうなったか（記録）の順に並べる。 */
export function menuFor(user: AuthUser | null): MenuGroup[] {
  return [
    {
      label: "入口",
      items: [
        { to: "/post", label: "投稿" },
        ...(user?.lineAvailable ? [{ to: "/chat", label: "チャット設定", also: "/line" }] : []),
        { to: "/api-settings", label: "API設定" },
      ],
    },
    { label: "出口", items: [{ to: "/connections", label: CONNECTIONS_LABEL }] },
    { label: "記録", items: [{ to: "/audit", label: "実行履歴" }] },
    ...(user?.isAdmin ? [{ label: "運営", items: [{ to: "/admin", label: "管理者" }] }] : []),
  ];
}
