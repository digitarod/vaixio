import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert } from "../ui/Alert";
import { platformLabel } from "./ConnectionCard";

type ConnectResult = { ok: true; platform: string; account?: string } | { ok: false; platform: string; message: string };

/**
 * OAuth連携のコールバック(interfaces/oauth/*)が `/connections?connected=...` または
 * `?connect_error=...&message=...` にリダイレクトしてくるので、その結果を表示する。
 * 再読み込みで同じメッセージが出続けないよう、表示後にクエリは消す。
 */
export function parseConnectResult(params: URLSearchParams): ConnectResult | undefined {
  const connected = params.get("connected");
  if (connected) return { ok: true, platform: connected, account: params.get("account") ?? undefined };
  const failed = params.get("connect_error");
  if (failed) return { ok: false, platform: failed, message: params.get("message") ?? "連携に失敗しました" };
  return undefined;
}

export function ConnectResultBanner() {
  const [params, setParams] = useSearchParams();
  const [result] = useState(() => parseConnectResult(params));

  useEffect(() => {
    // 初回表示時に一度だけクエリを消す（resultはuseStateの初期値で固定）
    if (result) setParams({}, { replace: true });
  }, [result, setParams]);

  if (!result) return null;
  const label = platformLabel(result.platform);
  return (
    <div className="mb-5">
      {result.ok ? (
        <Alert variant="info">
          {label}
          {result.account ? `「${result.account}」` : ""}を連携しました。
        </Alert>
      ) : (
        <Alert variant="error">
          {label}の連携に失敗しました: {result.message}
        </Alert>
      )}
    </div>
  );
}
