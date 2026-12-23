import { createHash, randomInt } from "node:crypto";

/** スタッフ登録コード（specs/dashboard-line-settings.md §4）。読み間違えやすい 0/O/1/I/L は使わない。 */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LENGTH = 8;
export const SENDER_CODE_TTL_MS = 15 * 60 * 1000;

export function generateSenderCode(): string {
  return Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

export function hashSenderCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** 「登録 ABCD2345」からコードを取り出す。全角・小文字・空白なしも受け付ける。 */
export function parseRegistration(text: string): string | undefined {
  return /^登録\s*([A-Z0-9]{8})$/.exec(text.normalize("NFKC").trim().toUpperCase())?.[1];
}
