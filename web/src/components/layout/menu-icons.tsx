/** メニューの線のアイコン。キーは画面のパス。 */
const PATHS: Record<string, string> = {
  "/post": "M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4",
  "/chat": "M4 5h16v11H9l-5 4V5ZM8 9h8M8 12.5h5",
  "/api-settings": "m8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  "/connections": "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4",
  "/audit": "M12 7v5l3.5 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  "/admin": "M12 3 5 6v5c0 4.5 2.9 8 7 10 4.1-2 7-5.5 7-10V6l-7-3Z",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
};

export function MenuIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ""} />
    </svg>
  );
}
