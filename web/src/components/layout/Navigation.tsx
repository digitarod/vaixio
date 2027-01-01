import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { menuFor, type MenuItem } from "./menu";

function useIsActive() {
  const { pathname } = useLocation();
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  return ({ to, also }: MenuItem) => under(to) || (also !== undefined && under(also));
}

export function SideNavigation() {
  const { user } = useAuth();
  const isActive = useIsActive();
  return (
    <nav className="mt-10 space-y-6" aria-label="メインナビゲーション">
      {menuFor(user).map((group) => (
        <div key={group.label} className="space-y-1">
          <p className="mb-2 px-3.5 text-[11px] text-white/45">{group.label}</p>
          {group.items.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition-all ${
                  active
                    ? "bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.06)]"
                    : "text-white/60 hover:bg-white/[0.05] hover:text-white/85"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#a596ff] shadow-[0_0_10px_#8d7cff]" : "bg-white/20"}`} />
                {item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** スマホ用。項目が増えても文字が詰まらないよう、横にスクロールできる。 */
export function MobileNavigation() {
  const { user } = useAuth();
  const isActive = useIsActive();
  return (
    <nav className="flex overflow-x-auto border-b border-[#e6e3eb] bg-white/92 px-2 backdrop-blur-xl lg:hidden" aria-label="メインナビゲーション">
      {menuFor(user)
        .flatMap((group) => group.items)
        .map((item) => {
          const active = isActive(item);
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? "page" : undefined}
              className={`relative grow whitespace-nowrap px-3 py-3 text-center text-xs font-medium transition-colors ${
                active ? "text-brand-700 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-brand-600" : "text-[#77717e]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
    </nav>
  );
}
