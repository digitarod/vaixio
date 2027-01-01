import { describe, expect, it } from "vitest";
import { menuFor } from "./menu";

const labels = (user: Parameters<typeof menuFor>[0]) => menuFor(user).map((g) => [g.label, ...g.items.map((i) => i.label)]);
const user = { email: "a@example.com", customerSlug: "c" };

describe("menuFor", () => {
  it("インプット→アウトプット→記録の順に並べ、チャットは契約のあるお店だけに出す", () => {
    expect(labels({ ...user, lineAvailable: true })).toEqual([
      ["インプット", "投稿", "チャット設定", "API設定"],
      ["アウトプット", "連携サービス"],
      ["記録", "実行履歴"],
    ]);
    expect(labels(user)[0]).toEqual(["インプット", "投稿", "API設定"]);
  });

  it("管理者にだけ運営のメニューを足す", () => {
    expect(labels({ ...user, isAdmin: true }).at(-1)).toEqual(["運営", "管理者"]);
  });
});
