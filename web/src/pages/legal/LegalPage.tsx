import { Link, useSearchParams } from "react-router-dom";
import { BrandLockup } from "../../components/brand/BrandLockup";
import { CONTACT_URL, type LegalDocument } from "./legal-types";
import { PRIVACY_EN } from "./privacy-en";
import { PRIVACY_JA } from "./privacy-ja";
import { TERMS_EN } from "./terms-en";
import { TERMS_JA } from "./terms-ja";

const DOCS: Record<"terms" | "privacy", Record<"ja" | "en", LegalDocument>> = {
  terms: { ja: TERMS_JA, en: TERMS_EN },
  privacy: { ja: PRIVACY_JA, en: PRIVACY_EN },
};

/** ログイン不要の公開ページ（/terms, /privacy）。?lang=en で英語版。 */
export function LegalPage({ kind }: { kind: "terms" | "privacy" }) {
  const [params] = useSearchParams();
  const lang = params.get("lang") === "en" ? "en" : "ja";
  const doc = DOCS[kind][lang];
  const other = lang === "en" ? "ja" : "en";

  return (
    <div className="min-h-screen bg-[#fbfafc] px-5 py-10 sm:px-8">
      <article className="mx-auto max-w-3xl">
        <header className="mb-8 flex items-center justify-between gap-4">
          <Link to="/login" aria-label="VAIXIO"><BrandLockup /></Link>
          <nav className="flex gap-4 text-sm" aria-label="言語 / Language">
            <Link to={`/${kind}${other === "en" ? "?lang=en" : ""}`} className="text-brand-700 underline" lang={other}>
              {other === "en" ? "English" : "日本語"}
            </Link>
          </nav>
        </header>
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[#191620]">{doc.title}</h1>
        <p className="mt-2 text-xs text-[#8a8490]">{doc.updated}</p>
        <p className="mt-6 text-sm leading-7 text-[#3d3844]">{doc.intro}</p>
        {doc.sections.map((section) => (
          <section key={section.heading} className="mt-8">
            <h2 className="mb-3 text-base font-semibold text-[#211d27]">{section.heading}</h2>
            {section.items && (
              <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-[#3d3844]">
                {section.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            )}
            {section.paragraphs?.map((p) => (
              <p key={p} className="mt-2 text-sm leading-7 text-[#3d3844]">{p}</p>
            ))}
          </section>
        ))}
        <footer className="mt-12 flex flex-wrap gap-5 border-t border-[#e6e3eb] pt-6 text-sm">
          <Link to={`/terms${lang === "en" ? "?lang=en" : ""}`} className="text-brand-700 underline">{lang === "en" ? "Terms of Service" : "利用規約"}</Link>
          <Link to={`/privacy${lang === "en" ? "?lang=en" : ""}`} className="text-brand-700 underline">{lang === "en" ? "Privacy Policy" : "プライバシーポリシー"}</Link>
          <a href={CONTACT_URL} className="text-brand-700 underline">{lang === "en" ? "Contact" : "お問い合わせ"}</a>
        </footer>
      </article>
    </div>
  );
}
