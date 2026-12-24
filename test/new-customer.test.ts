import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { CustomerConfig } from "../core/domain/schemas.js";
import { generateCustomerId } from "../core/registry/customer-id.js";
import { renderCustomerConfig } from "../tools/scaffold/new-customer.js";

describe("new-customer", () => {
  it("generates opaque ids that do not repeat", () => {
    const ids = new Set(Array.from({ length: 200 }, generateCustomerId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^c-[a-z2-9]{8}$/);
  });

  it("renders a valid config even when the shop name contains YAML syntax", () => {
    const name = `炭火焼 "あべ": #1 きや`;
    const config = CustomerConfig.parse(yaml.load(renderCustomerConfig("c-abcdefgh", name)));
    expect(config).toMatchObject({ customer: "c-abcdefgh", display_name: name, mcp_path: "/mcp/c-abcdefgh", allowed_tools: [] });
  });
});
