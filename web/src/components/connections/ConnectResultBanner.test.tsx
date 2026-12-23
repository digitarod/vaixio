import { render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ConnectResultBanner } from "./ConnectResultBanner";

function CurrentSearch() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ConnectResultBanner />
      <CurrentSearch />
    </MemoryRouter>,
  );
}

describe("ConnectResultBanner", () => {
  it("shows a success message after OAuth and clears the query", () => {
    renderAt("/connections?connected=instagram&account=%40digitarod");
    expect(screen.getByRole("alert")).toHaveTextContent("Instagram「@digitarod」を連携しました。");
    expect(screen.getByTestId("search")).toHaveTextContent("");
  });

  it("shows the failure reason", () => {
    renderAt("/connections?connect_error=google_business_profile&message=" + encodeURIComponent("権限がありません"));
    expect(screen.getByRole("alert")).toHaveTextContent("Googleビジネスプロフィールの連携に失敗しました: 権限がありません");
  });

  it("renders nothing without OAuth result params", () => {
    renderAt("/connections");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
