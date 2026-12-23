import { describe, expect, it } from "vitest";
import { CustomerConfig } from "./schemas.js";

const base = {
  customer: "shop",
  mcp_path: "/mcp/shop",
  allowed_tools: [],
  confirm_policy: { destructive: "dry_run_first" },
};

describe("CustomerConfig.line_inbound", () => {
  it("is optional", () => {
    expect(CustomerConfig.parse(base).line_inbound).toBeUndefined();
  });

  it("defaults confirm to line and allowed_senders to empty", () => {
    const parsed = CustomerConfig.parse({ ...base, line_inbound: { targets: ["instagram"] } });
    expect(parsed.line_inbound).toEqual({ targets: ["instagram"], allowed_senders: [], confirm: "line" });
  });

  it("requires the GBP location when google_business_profile is a target", () => {
    expect(() => CustomerConfig.parse({ ...base, line_inbound: { targets: ["google_business_profile"] } })).toThrow();
    const ok = CustomerConfig.parse({
      ...base,
      line_inbound: { targets: ["google_business_profile"], google_business_profile: { account_id: "1", location_id: "2" } },
    });
    expect(ok.line_inbound?.google_business_profile).toEqual({ account_id: "1", location_id: "2" });
  });
});
