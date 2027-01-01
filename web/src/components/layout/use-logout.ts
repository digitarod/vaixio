import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";

export function useLogout(): () => Promise<void> {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  return async () => {
    await signOut();
    navigate("/login", { replace: true });
  };
}
