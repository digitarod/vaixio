/** 利用規約・プライバシーポリシーの本文データ。表示は LegalPage が行う。仕様: specs/legal-pages.md */
export interface LegalSection {
  heading: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDocument {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
}

export const CONTACT_URL = "https://digitarod.com/%e3%81%8a%e5%95%8f%e5%90%88%e3%81%9b";
export const EFFECTIVE_DATE = "2026-12-03";
export const PRIVACY_REVISED_DATE = "2026-12-24";
