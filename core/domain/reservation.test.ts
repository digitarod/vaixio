import { describe, expect, it } from "vitest";
import { addDays, canCancel, DEFAULT_RESERVATION_OPTIONS, openSlots, type Period, type ReservationOptions } from "./reservation.js";

const at = (time: string, day = "2027-01-10"): Date => new Date(`${day}T${time}:00+09:00`);
const period = (from: string, to: string): Period => ({ start: at(from), end: at(to) });
const NOW = at("09:00", "2027-01-08");
const options = (patch: Partial<ReservationOptions> = {}): ReservationOptions => ({
  ...DEFAULT_RESERVATION_OPTIONS, hours: Array.from({ length: 7 }, () => ({ open: 600, close: 780 })), slotMinutes: 60, ...patch,
});
const times = (o: ReservationOptions, busy: Period[] = [], taken: Period[] = [], now = NOW, day = "2027-01-10", minutes = 60) =>
  openSlots(o, minutes, day, busy, taken, now).map((d) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(11, 16));

describe("空き時間の計算（specs/line-reservation.md §2）", () => {
  it("営業時間の中に収まる時刻だけを出し、休みの日は出さない", () => {
    expect(times(options())).toEqual(["10:00", "11:00", "12:00"]);
    expect(times(options(), [], [], NOW, "2027-01-10", 120)).toEqual(["10:00", "11:00"]);
    const sundayOff = options().hours.map((h, i) => (i === 0 ? null : h));
    expect(times(options({ hours: sundayOff }))).toEqual([]); // 2027-01-10は日曜
    expect(times(options({ hours: sundayOff }), [], [], NOW, "2027-01-11")).toHaveLength(3);
  });

  it("カレンダーの予定と重なる時刻を除く（ちょうど終わる時刻からは空き）", () => {
    expect(times(options(), [period("10:30", "11:00")])).toEqual(["11:00", "12:00"]);
    expect(times(options({ capacity: 5 }), [period("00:00", "23:59")])).toEqual([]);
  });

  it("準備時間を前後に空ける", () => {
    expect(times(options({ bufferMinutes: 10 }), [], [period("11:00", "12:00")])).toEqual([]);
    expect(times(options({ bufferMinutes: 10, slotMinutes: 30 }), [], [period("10:00", "11:00")])).toEqual(["11:30", "12:00"]);
  });

  it("同時に受けられる数まで受け、続けて入った予約を2件と数えない", () => {
    const two = options({ capacity: 2 });
    expect(times(two, [], [period("10:00", "11:00")])).toEqual(["10:00", "11:00", "12:00"]);
    expect(times(two, [], [period("10:00", "11:00"), period("10:00", "11:00")])).toEqual(["11:00", "12:00"]);
    expect(times(two, [], [period("10:00", "10:30"), period("10:30", "11:00")])).toEqual(["10:00", "11:00", "12:00"]);
  });

  it("直前と、先すぎる日は受けない", () => {
    expect(times(options({ leadHours: 3 }), [], [], at("08:00"))).toEqual(["11:00", "12:00"]);
    expect(times(options({ horizonDays: 1 }))).toEqual([]);
    expect(times(options({ horizonDays: 2 }))).toHaveLength(3);
  });

  it("取り消しは前日の締め切りまで。月をまたぐ日付も数えられる", () => {
    expect(canCancel(options(), at("10:00"), at("21:00", "2027-01-09"))).toBe(true);
    expect(canCancel(options(), at("10:00"), at("21:01", "2027-01-09"))).toBe(false);
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
  });
});
