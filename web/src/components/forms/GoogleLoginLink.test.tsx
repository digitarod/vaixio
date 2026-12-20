import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GoogleLoginLink } from "./GoogleLoginLink";

describe("GoogleLoginLink", () => {
  it("links to the plain start endpoint when no invite is given (login use case)", () => {
    render(<GoogleLoginLink />);
    const link = screen.getByRole("link", { name: /Googleでログイン/ });
    expect(link).toHaveAttribute("href", "/dashboard-api/auth/google/start");
  });

  it("includes an encoded invite query param when given (registration use case)", () => {
    render(<GoogleLoginLink inviteToken="tok en" />);
    const link = screen.getByRole("link", { name: /Googleでログイン/ });
    expect(link).toHaveAttribute("href", "/dashboard-api/auth/google/start?invite=tok%20en");
  });
});
