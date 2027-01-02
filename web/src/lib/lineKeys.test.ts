import { describe, expect, it } from "vitest";
import { checkLineKeys } from "./lineKeys";

describe("LINEの2つの値の貼り間違い", () => {
  it("正しい値は、前後の空白や改行があっても通す", () => {
    expect(checkLineKeys(" 1650000000\n", " 0123abcd ")).toBeNull();
  });
  it("逆・数字以外・途中の空白を見分ける", () => {
    expect(checkLineKeys("0123abcd", "1650000000")).toContain("逆");
    expect(checkLineKeys("@shop", "0123abcd")).toContain("数字だけ");
    expect(checkLineKeys("1650000000", "0123 abcd")).toContain("空白");
  });
});
