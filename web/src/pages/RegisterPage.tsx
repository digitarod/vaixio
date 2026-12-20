import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, fetchInvite } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout } from "../components/layout/AuthLayout";
import { RegisterForm } from "../components/forms/RegisterForm";
import { Alert } from "../components/ui/Alert";
import { Spinner } from "../components/ui/Spinner";
import { translateApiError } from "../lib/errorMessages";

/** 招待トークンはサーバーのログに残らないよう、URLの # 以降で受け取る（/register#invite=...）。 */
function readInviteToken(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, "")).get("invite");
}

export function RegisterPage() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const inviteToken = readInviteToken(useLocation().hash);
  const [customerName, setCustomerName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken) return;
    let cancelled = false;
    setCustomerName(null);
    setError(null);
    fetchInvite(inviteToken)
      .then((res) => {
        if (!cancelled) setCustomerName(res.customerName);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? translateApiError(err.code) : "通信エラーが発生しました。もう一度お試しください");
      });
    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  async function handleSuccess() {
    await refresh();
    navigate("/", { replace: true });
  }

  return (
    <AuthLayout
      title="新規登録"
      footer={
        <>
          既にアカウントをお持ちの方は{" "}
          <Link to="/login" className="font-medium text-brand-600 hover:underline">
            ログイン
          </Link>
        </>
      }
    >
      {!inviteToken ? (
        <Alert variant="info">登録には招待リンクが必要です。担当者から届いた招待リンクを開いてください</Alert>
      ) : error ? (
        <Alert variant="error">{error}</Alert>
      ) : customerName === null ? (
        <Spinner label="招待を確認しています..." />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-slate-600">
            <strong className="font-semibold">{customerName}</strong> の担当者として登録します
          </p>
          <RegisterForm inviteToken={inviteToken} onSuccess={handleSuccess} />
        </div>
      )}
    </AuthLayout>
  );
}
