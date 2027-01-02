/** 送る前に分かる貼り間違い（specs/line-easy-connect.md §1）。問題が無ければ null。 */
export function checkLineKeys(channelId: string, channelSecret: string): string | null {
  const [id, secret] = [channelId.trim(), channelSecret.trim()];
  const idIsNumber = /^[0-9]+$/.test(id);
  if (!idIsNumber && /^[0-9]+$/.test(secret)) return "チャネルIDとチャネルシークレットが逆になっています。入れ替えて貼り付けてください";
  if (!idIsNumber) return "チャネルIDは数字だけです。「@」から始まるIDやお店の名前ではなく、「チャネルID」の数字を貼り付けてください";
  if (/\s/.test(secret)) return "チャネルシークレットの途中に空白が入っています。もう一度コピーして貼り付けてください";
  return null;
}
