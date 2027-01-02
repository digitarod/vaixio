import { describe, expect, it } from "vitest";
import type { ReservationOptions } from "../../api/reservation";
import { newMenu, optionsProblem, toMinutes, toTime } from "./options";

const base: ReservationOptions = {
  hours: Array.from({ length: 7 }, () => ({ open: 600, close: 1140 })),
  menus: [{ id: "a", name: "カット", minutes: 60, price: null, active: true }],
  busyCalendars: ["primary"], slotMinutes: 30, bufferMinutes: 0, capacity: 1, leadHours: 3, horizonDays: 30, cancelHour: 21,
};

describe("LINE予約の入力", () => {
  it("時刻と分を変換し、終わりの0時は24時とする", () => {
    expect(toTime(605)).toBe("10:05");
    expect(toMinutes("10:05")).toBe(605);
    expect(toMinutes("00:00")).toBe(0);
    expect(toMinutes("00:00", true)).toBe(1440);
    expect(toTime(1440)).toBe("00:00");
  });

  it("保存できない入力の理由を返す", () => {
    expect(optionsProblem(base)).toBeUndefined();
    expect(optionsProblem({ ...base, menus: [newMenu([])] })).toContain("名前");
    expect(optionsProblem({ ...base, menus: [{ ...base.menus[0], minutes: 0 }] })).toContain("所要時間");
    expect(optionsProblem({ ...base, hours: [{ open: 600, close: 600 }, ...base.hours.slice(1)] })).toContain("日曜日");
  });
});
