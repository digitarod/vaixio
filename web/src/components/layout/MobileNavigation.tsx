import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { Button } from "../ui/Button";
import { menuFor, MOBILE_TABS } from "./menu";
import { MenuIcon } from "./menu-icons";
import { useIsActive } from "./use-is-active";
import { useLogout } from "./use-logout";

const TAB = "flex min-w-0 flex-col items-center gap-1 pb-2.5 pt-2 text-[11px] font-medium transition-colors";

/** スマホ用。よく使う3つと「メニュー」を画面の下に置き、残りは「メニュー」の中に並べる。 */
export function MobileNavigation() {
  const { user } = useAuth();
  const isActive = useIsActive();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const groups = menuFor(user);
  const items = groups.flatMap((group) => group.items);
  const tabs = items.filter((item) => MOBILE_TABS.includes(item.to));
  const menuActive = open || items.some((item) => !MOBILE_TABS.includes(item.to) && isActive(item));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    // 後ろの画面が一緒に動かないようにする
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);
  const color = (active: boolean) => (active ? "text-brand-700" : "text-[#77717e]");

  return (
    <nav className="lg:hidden" aria-label="メインナビゲーション">
      <div className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-[#e6e3eb] bg-white">
        {tabs.map((item) => {
          const active = isActive(item);
          return (
            <Link key={item.to} to={item.to} onClick={close} aria-current={active ? "page" : undefined} className={`${TAB} ${color(active && !open)}`}>
              <MenuIcon name={item.to} />
              {item.label}
            </Link>
          );
        })}
        <button ref={toggleRef} type="button" aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen(!open)} className={`${TAB} ${color(menuActive)}`}>
          <MenuIcon name={open ? "close" : "menu"} />
          {open ? "閉じる" : "メニュー"}
        </button>
      </div>
      {open && (
        <div id="mobile-menu" className="fixed inset-0 z-[35] overflow-y-auto bg-white px-5 pb-24 pt-6">
          {groups.map((group) => (
            <div key={group.label} className="mb-5">
              <p className="mb-1 text-xs text-[#77717e]">{group.label}</p>
              {group.items.map((item) => {
                const active = isActive(item);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={close}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-3 border-b border-[#eeeaf1] py-3.5 text-[15px] ${active ? "font-semibold text-brand-700" : "text-[#3f3a46]"}`}
                  >
                    <MenuIcon name={item.to} />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
          <div className="flex items-center justify-between gap-4 pt-2">
            <div className="min-w-0 text-xs text-[#706a78]">
              {user?.customerName && <p className="truncate font-semibold text-[#3f3a46]">{user.customerName}</p>}
              <p className="truncate">{user?.email}</p>
            </div>
            <div className="shrink-0 whitespace-nowrap"><Button variant="secondary" onClick={() => void logout()}>ログアウト</Button></div>
          </div>
        </div>
      )}
    </nav>
  );
}
