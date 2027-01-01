import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Connection } from "../../api/types";
import { ConnectionsList } from "./ConnectionsList";

const ALL = ["instagram", "facebook_page", "google_business_profile", "tiktok"];

describe("ConnectionsList", () => {
  it("契約に含まれないサービスの連携ボタンは出さない", () => {
    render(<ConnectionsList connections={[]} customerSlug="acme-corp" connectable={["instagram"]} />);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Instagramを連携する"]);
  });

  it("renders an empty state with a prominent connect link when there are no connections", () => {
    render(<ConnectionsList connections={[]} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("まだ連携済みのサービスがありません")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Instagramを連携する" });
    expect(link).toHaveAttribute("href", "/oauth/instagram/start?customer=acme-corp");
    const fbLink = screen.getByRole("link", { name: "Facebookページを連携する" });
    expect(fbLink).toHaveAttribute("href", "/oauth/facebook-page/start?customer=acme-corp");
    const gbpLink = screen.getByRole("link", { name: "Googleビジネスプロフィールを連携する" });
    expect(gbpLink).toHaveAttribute("href", "/oauth/google-business-profile/start?customer=acme-corp");
    const tiktokLink = screen.getByRole("link", { name: "TikTokを連携する" });
    expect(tiktokLink).toHaveAttribute("href", "/oauth/tiktok/start?customer=acme-corp");
  });

  it("renders one connection as a card", () => {
    const connections: Connection[] = [
      { platform: "instagram", accountName: "vaixio_official", expiresAt: "2027-01-01T00:00:00.000Z" },
    ];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("vaixio_official")).toBeInTheDocument();
    expect(screen.getByText("Instagram")).toBeInTheDocument();
  });

  it("アカウントのIDと連携した日を出す", () => {
    const connections: Connection[] = [
      { platform: "instagram", accountId: "17841400000000000", accountName: "acme", connectedAt: "2027-01-01T03:00:00.000Z", expiresAt: null },
    ];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("17841400000000000")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "InstagramアカウントのIDをコピー" })).toBeInTheDocument();
    expect(screen.getByText("2027年1月1日")).toBeInTheDocument();
  });

  it("連携した日の記録が無い連携では、日付の行を出さない", () => {
    const connections: Connection[] = [{ platform: "tiktok", accountId: "open-1", connectedAt: null, expiresAt: null, autoRefresh: true }];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("open-1")).toBeInTheDocument();
    expect(screen.queryByText("連携した日")).not.toBeInTheDocument();
  });

  it("renders multiple connections as multiple cards, and always shows the connect link", () => {
    const connections: Connection[] = [
      { platform: "instagram", accountName: "account_a", expiresAt: "2027-01-01T00:00:00.000Z" },
      { platform: "instagram_secondary", accountName: "account_b", expiresAt: null },
    ];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("account_a")).toBeInTheDocument();
    expect(screen.getByText("account_b")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Instagramを連携する" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Facebookページを連携する" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Googleビジネスプロフィールを連携する" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "TikTokを連携する" })).toBeInTheDocument();
  });

  it("shows an expiring-soon warning when expiresAt is within 7 days", () => {
    const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const connections: Connection[] = [{ platform: "instagram", accountName: "soon_expiring", expiresAt: soon }];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("まもなく期限切れ")).toBeInTheDocument();
  });

  it("does not warn about expiry for auto-refreshed connections (short-lived access tokens)", () => {
    const inOneHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const connections: Connection[] = [
      { platform: "google_business_profile", accountName: "Rod Digital", expiresAt: inOneHour, autoRefresh: true },
    ];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.queryByText("まもなく期限切れ")).not.toBeInTheDocument();
    expect(screen.getByText("自動で更新します")).toBeInTheDocument();
  });

  it("shows an expired warning when expiresAt is in the past", () => {
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const connections: Connection[] = [{ platform: "instagram", accountName: "already_expired", expiresAt: past }];
    render(<ConnectionsList connections={connections} customerSlug="acme-corp" connectable={ALL} />);

    expect(screen.getByText("期限切れ")).toBeInTheDocument();
  });
});
