import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "../client.js";
import { upsertCustomer } from "./customers.js";
import {
  createLineDraft,
  expireStaleLineDrafts,
  findOpenLineDraft,
  getLineDraft,
  transitionLineDraft,
  updateLineDraft,
} from "./line-post-drafts.js";

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("line-post-drafts repository", () => {
  afterAll(async () => {
    await closeDb();
  });

  it("finds the open draft for a sender and lets only one transition to posting win", async () => {
    const customer = await upsertCustomer(`test-line-draft-${Date.now()}`);
    const draft = await createLineDraft({ customerId: customer.id, senderId: "U1", expiresAt: new Date(Date.now() + 60_000) });
    expect(draft.status).toBe("collecting");
    expect(draft.media).toEqual([]);

    await updateLineDraft(draft.id, { status: "awaiting_confirm", caption: "hi", media: [{ media_id: "m", url: "u", line_message_id: "1", received_at: "t" }] });
    const open = await findOpenLineDraft(customer.id, "U1");
    expect(open?.id).toBe(draft.id);
    expect(open?.media).toHaveLength(1);
    expect(await findOpenLineDraft(customer.id, "U2")).toBeUndefined();

    expect(await transitionLineDraft(draft.id, ["awaiting_confirm"], "posting")).toBe(true);
    expect(await transitionLineDraft(draft.id, ["awaiting_confirm"], "posting")).toBe(false);
    expect(await findOpenLineDraft(customer.id, "U1")).toBeUndefined();

    const other = await upsertCustomer(`test-line-draft-other-${Date.now()}`);
    expect(await getLineDraft(draft.id, other.id)).toBeUndefined();
  });

  it("expires stale open drafts", async () => {
    const customer = await upsertCustomer(`test-line-draft-expire-${Date.now()}`);
    const stale = await createLineDraft({ customerId: customer.id, senderId: "U1", expiresAt: new Date(Date.now() - 1_000) });
    const expired = await expireStaleLineDrafts(new Date());
    expect(expired.map((d) => d.id)).toContain(stale.id);
    expect((await getLineDraft(stale.id, customer.id))?.status).toBe("expired");
  });
});
