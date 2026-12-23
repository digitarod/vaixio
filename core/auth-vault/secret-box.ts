import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** 実行時に受け取った秘密（OAuthトークン・画面で登録したキー）を暗号化する鍵。32byteのbase64。 */
export function getEncryptionKey(): Buffer {
  const raw = process.env.VAULT_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "VAULT_ENCRYPTION_KEY が未設定です。`openssl rand -base64 32` などで32byteの鍵を生成して設定してください",
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("VAULT_ENCRYPTION_KEY は base64 エンコードされた32byteの鍵である必要があります");
  }
  return key;
}

/**
 * AES-256-GCMで1つの値を暗号化し、DBの1列に入る文字列にする。
 * context（顧客ID＋用途）を認証付きデータに含めるため、別の顧客の行へ移しても復号できない。
 */
export function sealSecret(plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), ciphertext].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function openSecret(sealed: string, context: string): string {
  const [version, iv, tag, ciphertext] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error("暗号化された値の形式が不正です");
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
