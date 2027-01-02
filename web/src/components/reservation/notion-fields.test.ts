import { describe, expect, it } from "vitest";
import { columnsProblem, guessColumns, MENU_FIELDS, RECORD_FIELDS } from "./notion-fields";

const column = (id: string, name: string, type: string) => ({ id, name, type });

describe("Notionの列の対応づけ", () => {
  it("名前と種類から列を選び、無い必須の列は足し方を案内する", () => {
    const columns = [column("t", "お客様", "title"), column("d", "来店", "date"), column("m", "メニュー", "select"), column("x", "メモ", "rich_text")];
    const selected = guessColumns(RECORD_FIELDS, columns);
    expect(selected).toEqual({ name: "t", date: "d", number: null, menu: "m", status: null });
    expect(columnsProblem(RECORD_FIELDS, selected)).toContain("「予約番号」");
    expect(columnsProblem(RECORD_FIELDS, { ...selected, number: "x" })).toBeUndefined();
    expect(columnsProblem(RECORD_FIELDS, { ...selected, number: "t" })).toContain("同じ列");
  });

  it("数値の列は、名前が合うものだけを選ぶ", () => {
    const columns = [column("t", "メニュー", "title"), column("p", "料金", "number"), column("n", "所要時間", "number")];
    expect(guessColumns(MENU_FIELDS, columns)).toEqual({ name: "t", minutes: "n", price: "p", active: null });
    expect(guessColumns(MENU_FIELDS, [column("t", "x", "title"), column("o", "並び順", "number")]).minutes).toBeNull();
  });
});
