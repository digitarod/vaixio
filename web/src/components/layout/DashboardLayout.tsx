import { Outlet } from "react-router-dom";
import { BrandLockup } from "../brand/BrandLockup";
import { MobileNavigation } from "./MobileNavigation";
import { SideNavigation } from "./Navigation";
import { TopBar } from "./TopBar";

export function DashboardLayout() {
  return (
    <div className="min-h-screen bg-[#f6f5f8] lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="relative hidden h-screen flex-col overflow-hidden bg-[#0b0a10] px-5 py-7 lg:sticky lg:top-0 lg:flex">
        <div className="pointer-events-none absolute -right-24 top-10 h-60 w-60 rounded-full bg-brand-600/15 blur-3xl" aria-hidden="true" />
        <div className="relative"><BrandLockup tone="light" showTagline /></div>
        <SideNavigation />
        <div className="relative mt-auto border-t border-white/[0.08] pt-5">
          <div className="flex items-center gap-2 font-mono text-[8px] tracking-[0.14em] text-white/35">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" /> ALL SYSTEMS OPERATIONAL
          </div>
          <p className="mt-2 text-[10px] leading-4 text-white/25">Human clarity. Agent-ready infrastructure.</p>
        </div>
      </aside>
      <div className="min-w-0">
        <TopBar />
        <main className="mx-auto max-w-6xl px-5 pb-28 pt-8 sm:px-8 sm:pt-10 lg:px-10 lg:py-12">
          <Outlet />
        </main>
        <MobileNavigation />
      </div>
    </div>
  );
}
