import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { menuFor } from "./menu";
import { useIsActive } from "./use-is-active";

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
