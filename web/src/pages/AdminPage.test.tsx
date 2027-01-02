import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminCustomer } from "../api/admin";
import { AdminPage } from "./AdminPage";

const shop: AdminCustomer = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "c-abcdefgh",
  name: "テスト商店",
  managedBy: "dashboard",
  features: ["instagram"],
  suspended: false,
  own: false,
  users: [],
  invites: [],
  connections: [],
  lineConnected: false,
};
const configShop: AdminCustomer = { ...shop, id: "22222222-2222-4222-8222-222222222222", slug: "file-shop", name: "ファイルの店", managedBy: "config", features: [], own: true };

function mockApi(customers: AdminCustomer[]) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, path, body: init?.body ? JSON.parse(init.body as string) : undefined });
      const body = method === "GET" ? { customers } : path.endsWith("/invites") ? { token: "tok", expiresAt: "2026-12-31T00:00:00.000Z" } : { id: "new" };
      return { status: 200, ok: true, json: async () => body };
    }),
  );
  return calls;
}

describe("AdminPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("店名と機能を選んでお店を追加する。LINEだけでは追加できない", async () => {
    const calls = mockApi([]);
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "お店を追加" }));
    fireEvent.change(screen.getByLabelText("店名"), { target: { value: " 新しい店 " } });
    fireEvent.click(screen.getByRole("checkbox", { name: /スタッフがLINEで/ }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText(/InstagramかGoogleビジネスプロフィールかLINE予約かAIの自動応答も選んでください/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);

    fireEvent.click(screen.getByRole("checkbox", { name: /^Instagram/ }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(screen.queryByLabelText("店名")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: "/dashboard-api/admin/customers", body: { name: "新しい店", features: ["line", "instagram"] } });
  });

  it("招待リンクを発行直後に表示する", async () => {
    mockApi([shop]);
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "招待リンクを発行" }));
    expect(await screen.findByLabelText("招待リンク")).toHaveTextContent(`${window.location.origin}/register#invite=tok`);
  });

  it("停止は確認してから実行する", async () => {
    const calls = mockApi([shop]);
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "利用を停止" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "停止する" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith(`${shop.id}/suspend`))).toBe(true));
  });

  it("設定ファイルのお店には、変更と停止のボタンを出さない", async () => {
    mockApi([configShop]);
    render(<AdminPage />);
    const card = within(await screen.findByRole("article", { name: "ファイルの店" }));
    expect(card.getByText("設定ファイルで管理")).toBeInTheDocument();
    expect(card.getByRole("button", { name: "招待リンクを発行" })).toBeInTheDocument();
    expect(card.queryByRole("button", { name: "利用を停止" })).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: "店名・機能を変更" })).not.toBeInTheDocument();
  });
});
