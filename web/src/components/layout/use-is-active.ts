import { useLocation } from "react-router-dom";
import type { MenuItem } from "./menu";

/** 今開いている画面のメニューかどうかを返す関数。 */
export function useIsActive(): (item: MenuItem) => boolean {
  const { pathname } = useLocation();
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  return ({ to, also }) => under(to) || (also !== undefined && under(also));
}
