import { randomInt } from "node:crypto";

/** 顧客IDはURLに出るため、店名と無関係なランダム値にする（specs/customer-access.md §3）。紛らわしい 0 1 i l o u を除く。 */
const ALPHABET = "abcdefghjkmnpqrstvwxyz23456789";
const PATTERN = /^c-[a-z0-9]{8}$/;

export function generateCustomerId(): string {
  return `c-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
}

export function isGeneratedCustomerId(value: string): boolean {
  return PATTERN.test(value);
}
