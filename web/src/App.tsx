import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { AdminRoute, ProtectedRoute, RedirectIfAuthenticated } from "./auth/ProtectedRoute";
import { DashboardLayout } from "./components/layout/DashboardLayout";
import { AdminPage } from "./pages/AdminPage";
import { AnswerPage } from "./pages/AnswerPage";
import { ApiSettingsPage } from "./pages/ApiSettingsPage";
import { AuditPage } from "./pages/AuditPage";
import { ChatPage } from "./pages/ChatPage";
import { ConnectionsPage } from "./pages/ConnectionsPage";
import { LinePage } from "./pages/LinePage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ReservationPage } from "./pages/ReservationPage";
import { PostPage } from "./pages/PostPage";
import { LegalPage } from "./pages/legal/LegalPage";
import { RegisterPage } from "./pages/RegisterPage";

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route
          path="/login"
          element={
            <RedirectIfAuthenticated>
              <LoginPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/register"
          element={
            <RedirectIfAuthenticated>
              <RegisterPage />
            </RedirectIfAuthenticated>
          }
        />

        <Route element={<ProtectedRoute />}>
          <Route element={<DashboardLayout />}>
            <Route index element={<Navigate to="/connections" replace />} />
            <Route path="connections" element={<ConnectionsPage />} />
            <Route path="post" element={<PostPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="chat" element={<ChatPage />} />
            <Route path="api-settings" element={<ApiSettingsPage />} />
            <Route path="line" element={<LinePage />} />
            <Route path="reservation" element={<ReservationPage />} />
            <Route path="ai-answer" element={<AnswerPage />} />
            <Route element={<AdminRoute />}>
              <Route path="admin" element={<AdminPage />} />
            </Route>
          </Route>
        </Route>

        <Route path="/terms" element={<LegalPage kind="terms" />} />
        <Route path="/privacy" element={<LegalPage kind="privacy" />} />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </AuthProvider>
  );
}
