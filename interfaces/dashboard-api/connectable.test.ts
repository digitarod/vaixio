import { describe, expect, it } from "vitest";
import { connectablePlatforms } from "./connectable.js";

describe("connectablePlatforms", () => {
  it("returns only the services whose tools are allowed", () => {
    expect(connectablePlatforms(["tiktok.post.create", "instagram.post.create", "line.message.send", "vaixio.health"])).toEqual(["instagram", "tiktok"]);
    expect(connectablePlatforms([])).toEqual([]);
  });
});
