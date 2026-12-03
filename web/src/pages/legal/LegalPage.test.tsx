import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LegalPage } from "./LegalPage";

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/terms" element={<LegalPage kind="terms" />} />
        <Route path="/privacy" element={<LegalPage kind="privacy" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("LegalPage", () => {
  it("shows the Japanese privacy policy with TikTok data handling and a link to English", () => {
    renderAt("/privacy");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("VAIXIO プライバシーポリシー");
    expect(screen.getByText(/user\.info\.basic による open_id/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "English" })).toHaveAttribute("href", "/privacy?lang=en");
  });

  it("shows the English terms with ?lang=en", () => {
    renderAt("/terms?lang=en");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("VAIXIO Terms of Service");
    expect(screen.getByText(/Music Usage Confirmation/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy?lang=en");
  });
});
