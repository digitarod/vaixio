import type { Connection } from "../../api/types";
import { EmptyState } from "../ui/EmptyState";
import { ConnectionCard } from "./ConnectionCard";
import { FacebookPageConnectLink } from "./FacebookPageConnectLink";
import { GoogleBusinessProfileConnectLink } from "./GoogleBusinessProfileConnectLink";
import { GoogleCalendarConnectLink } from "./GoogleCalendarConnectLink";
import { InstagramConnectLink } from "./InstagramConnectLink";
import { NotionConnectLink } from "./NotionConnectLink";
import { TikTokConnectLink } from "./TikTokConnectLink";

interface ConnectionsListProps {
  connections: Connection[];
  customerSlug: string | undefined;
  /** 契約に含まれるサービス。含まれないサービスの連携ボタンは出さない */
  connectable: string[];
}

const CONNECT_LINKS = [
  { platform: "instagram", Link: InstagramConnectLink },
  { platform: "facebook_page", Link: FacebookPageConnectLink },
  { platform: "google_business_profile", Link: GoogleBusinessProfileConnectLink },
  { platform: "tiktok", Link: TikTokConnectLink },
  { platform: "google_calendar", Link: GoogleCalendarConnectLink },
  { platform: "notion", Link: NotionConnectLink },
];

function ConnectLinks({ customerSlug, connectable }: Omit<ConnectionsListProps, "connections">) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {CONNECT_LINKS.filter(({ platform }) => connectable.includes(platform)).map(({ platform, Link }) => (
        <Link key={platform} customerSlug={customerSlug} />
      ))}
    </div>
  );
}

export function ConnectionsList({ connections, customerSlug, connectable }: ConnectionsListProps) {
  if (connections.length === 0) {
    return (
      <EmptyState
        title="まだ連携済みのサービスがありません"
        description={
          connectable.length > 0
            ? "サービスと連携すると、投稿の自動化や実行履歴の確認がここでできるようになります。"
            : "この契約には、ここで連携するサービスが含まれていません。"
        }
        action={<ConnectLinks customerSlug={customerSlug} connectable={connectable} />}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="font-mono text-[9px] tracking-[0.16em] text-[#9187ac]">ACTIVE CONNECTIONS</p>
          <h2 className="mt-1.5 text-sm font-semibold text-[#514b58]">連携中のサービス</h2>
        </div>
        <ConnectLinks customerSlug={customerSlug} connectable={connectable} />
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {connections.map((connection) => (
          <ConnectionCard key={connection.platform} connection={connection} />
        ))}
      </div>
    </div>
  );
}
