import { request } from "./client";
import type { ReservationOverview } from "./reservation";

/** LINE予約のNotion連携のAPI（specs/line-reservation.md §7）。列はNotionの列のIDで指定する。 */
export interface NotionTableConfig {
  sourceId: string;
  sourceName: string;
  columns: Record<string, string | null>;
}
export interface NotionRecordConfig extends NotionTableConfig {
  statusNames: { booked: string; cancelled: string };
}

export interface NotionOverview {
  connected: boolean;
  record: NotionRecordConfig | null;
  recordFailures: number;
  menus: NotionTableConfig | null;
  menusSyncedAt: string | null;
  menusError: string | null;
}

export interface NotionColumn {
  id: string;
  name: string;
  type: string;
  options?: string[];
}

const BASE = "/reservation/notion";
const put = (path: string, config: unknown): Promise<ReservationOverview> => request(`${BASE}/${path}`, { method: "PUT", body: JSON.stringify({ config }) });

export function fetchNotionSources(): Promise<{ sources: Array<{ id: string; name: string }> }> {
  return request(`${BASE}/sources`);
}

export function fetchNotionSource(id: string): Promise<{ id: string; name: string; columns: NotionColumn[] }> {
  return request(`${BASE}/sources/${encodeURIComponent(id)}`);
}

export const saveNotionRecord = (config: Omit<NotionRecordConfig, "sourceName"> | null) => put("record", config);
export const saveNotionMenus = (config: Omit<NotionTableConfig, "sourceName"> | null) => put("menus", config);

export function syncNotionMenus(): Promise<ReservationOverview> {
  return request(`${BASE}/menus/sync`, { method: "POST" });
}
