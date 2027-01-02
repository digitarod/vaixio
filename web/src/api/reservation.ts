import { translateApiError } from "../lib/errorMessages";
import { ApiError, request } from "./client";
import type { NotionOverview } from "./reservation-notion";

/** LINE予約のAPI（specs/line-reservation.md §9）。時刻は日本時間の0時からの分。 */
export interface ReservationMenu {
  id: string;
  name: string;
  minutes: number;
  price: number | null;
  active: boolean;
}

export interface ReservationOptions {
  /** 日曜から土曜。休みは null */
  hours: Array<{ open: number; close: number } | null>;
  menus: ReservationMenu[];
  busyCalendars: string[];
  slotMinutes: number;
  bufferMinutes: number;
  capacity: number;
  leadHours: number;
  horizonDays: number;
  cancelHour: number;
}

export interface ReservationBooking {
  id: string;
  name: string | null;
  menu: string;
  startsAt: string;
  endsAt: string;
}

export interface ReservationOverview {
  lineConnected: boolean;
  staffCount: number;
  calendarConnected: boolean;
  enabled: boolean;
  options: ReservationOptions;
  upcoming: ReservationBooking[];
  /** 契約に含まれなければ null */
  notion: NotionOverview | null;
}

export function fetchReservation(): Promise<ReservationOverview> {
  return request("/reservation");
}

export function saveReservation(enabled: boolean, options: ReservationOptions): Promise<ReservationOverview> {
  return request("/reservation", { method: "PUT", body: JSON.stringify({ enabled, options }) });
}

export function cancelBooking(id: string): Promise<ReservationOverview> {
  return request(`/reservation/bookings/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function describeReservationError(err: unknown): string {
  if (!(err instanceof ApiError)) return translateApiError("RESERVATION_UNAVAILABLE");
  return err.detail?.message ?? translateApiError(err.code);
}
