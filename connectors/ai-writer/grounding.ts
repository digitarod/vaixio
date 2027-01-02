/**
 * AIの答えに、資料に無い数字や連絡先が混ざっていないかを確かめる（specs/line-ai-answer.md §4）。
 * 値段・電話番号・URLの間違いはお客様に迷惑がかかるため、AIの指示だけに任せない。
 */
const DOMAIN = /(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#][\w\-./?%&=#~+:@]*)?/gi;
const PHONE = /\+?\d[\d\-() ]{7,}\d/g;

/** 全角と半角をそろえ、桁区切りの「,」を外す。 */
const normalize = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[‐‑–—−ー](?=\d)/g, "-");
const digits = (text: string): string => text.replace(/\D/g, "");

export function isGrounded(answer: string, sources: string): boolean {
  const said = normalize(answer);
  const known = normalize(sources);
  const urls = (said.match(DOMAIN) ?? []).map((u) => u.replace(/[.,:?]+$/, ""));
  if (urls.some((u) => !known.includes(u))) return false;
  const phones = new Set((known.match(PHONE) ?? []).map(digits));
  if ((said.match(PHONE) ?? []).some((p) => !phones.has(digits(p)))) return false;
  const numbers = new Set(known.match(/\d+/g) ?? []);
  return (said.match(/\d+/g) ?? []).every((n) => n.length < 3 || numbers.has(n));
}
