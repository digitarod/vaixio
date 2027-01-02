import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../core/db/client.js";
import { saveAnswerSettings } from "../../core/db/repositories/ai-answer.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { saveReservationSettings } from "../../core/db/repositories/reservations.js";
import { DEFAULT_ANSWER_OPTIONS } from "../../core/domain/ai-answer.js";
import { DEFAULT_RESERVATION_OPTIONS } from "../../core/domain/reservation.js";
import type { HandleToolCallOptions, Router } from "../../core/router/index.js";
import type { InboundEvent } from "../webhooks/line-events.js";

const TOOLS = ["ai_writer.answer.suggest", "google_sheets.sheet.read", "line.message.send", "line.message.reply", "google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete"];
const state = vi.hoisted(() => ({ customerId: "" }));
vi.mock("../../core/registry/customer-config.js", () => ({ loadCustomerConfig: async (customer: string) => ({ customer, allowed_tools: TOOLS }) }));
vi.mock("../../core/registry/line-connection.js", () => ({
  loadLineConnection: async () => ({ managedBy: "dashboard", customerId: state.customerId, inbound: { targets: ["instagram"], confirm: "line" }, allowedSenders: ["Ustaff"], channelSecret: () => "secret" }),
}));
const { mountLineWebhook } = await import("../webhooks/line-webhook.js");

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

/** 予約・写真の投稿・自動応答が、互いの操作を取らないことを、Webhookの入口から確かめる。 */
runIfDb("LINEの入口での振り分け", () => {
  let customer: CustomerRecord;
  let server: Server;
  const calls: Array<{ tool: string; args: { question?: string; message?: string } }> = [];
  const staff: InboundEvent[] = [];

  beforeAll(async () => {
    customer = await upsertCustomer(`test-answer-hook-${Date.now()}`);
    state.customerId = customer.id;
    await saveAnswerSettings(customer.id, true, { ...DEFAULT_ANSWER_OPTIONS, qa: [{ question: "駐車場は？", answer: "2台" }] });
    await saveReservationSettings(customer.id, true, { ...DEFAULT_RESERVATION_OPTIONS, menus: [{ id: "cut", name: "カット", minutes: 60, price: null, active: true }] });
    const router = {
      handleToolCall: async ({ toolName, args }: HandleToolCallOptions) => {
        calls.push({ tool: toolName, args: args as object });
        return { ok: true, data: toolName.startsWith("ai_writer") ? { kind: "answer", answer: "2台です。" } : { busy: [] } };
      },
    } as unknown as Router;
    const app = express();
    mountLineWebhook(app, router, { handle: async (_c, _id, _cfg, event) => void staff.push(event), forward: async () => undefined });
    server = app.listen(0);
  });
  afterAll(async () => {
    server.close();
    await closeDb();
  });

  async function receive(userId: string, text: string, waitMs: number) {
    const body = JSON.stringify({ destination: "U", events: [{ type: "message", replyToken: "rt", source: { type: "user", userId }, message: { id: "1", type: "text", text } }] });
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks/line/${customer.slug}`, {
      method: "POST",
      headers: { "x-line-signature": createHmac("sha256", "secret").update(body).digest("base64") },
      body,
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, waitMs));
  }
  const aiCalls = () => calls.filter((c) => c.tool === "ai_writer.answer.suggest").map((c) => c.args.question);

  it("予約の言葉は予約へ、スタッフの文章は投稿へ、お客様の質問だけが自動応答へ進む", async () => {
    await receive("Uguest", "予約", 800);
    expect(calls.find((c) => c.tool === "line.message.reply")!.args.message).toContain("予約を受け付けます");
    await receive("Ustaff", "新メニューです", 300);
    expect(staff).toMatchObject([{ kind: "text", text: "新メニューです" }]);
    await receive("Uother", "駐車場は？", 2800);
    expect(aiCalls()).toEqual(["駐車場は？"]);
    expect(calls.at(-1)!.args.message).toContain("2台です。");
  });
});
