import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout } from "../components/layout/AuthLayout";
import { LoginForm } from "../components/forms/LoginForm";
import { Alert } from "../components/ui/Alert";

export function LoginPage() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [searchParams] = useSearchParams();

  async function handleSuccess() {
    await refresh();
    navigate("/", { replace: true });
  }

  return (
    <AuthLayout
      title="ログイン"
      footer={
        <>
          アカウントをお持ちでない方は{" "}
          <Link to="/register" className="font-medium text-brand-600 hover:underline">
            新規登録（招待制）
          </Link>
        </>
      }
    >
      {searchParams.get("reason") === "connect" && (
        <div className="mb-4">
          <Alert variant="info">サービスの連携にはログインが必要です。ログイン後に「連携する」からやり直してください</Alert>
        </div>
      )}
      <LoginForm onSuccess={handleSuccess} />
    </AuthLayout>
  );
}
