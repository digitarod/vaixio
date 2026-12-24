import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import yaml from "js-yaml";
import { upsertCustomer } from "../db/repositories/customers.js";
import { findManagedCustomerBySlug } from "../db/repositories/managed-customers.js";
import { CustomerConfig } from "../domain/schemas.js";
import { log } from "../telemetry/logger.js";
import { isGeneratedCustomerId } from "./customer-id.js";
import { toolsForFeatures } from "./features.js";

const customersDir = join(process.cwd(), "customers");

const cache = new Map<string, CustomerConfig>();

/**
 * §5: customers/<name>/config.yaml が「顧客専用MCPサーバー」の実体。
 * ファイルが無ければ、管理者画面で追加したお店（DB）を探す（specs/admin-console.md §2）。
 * 存在しない顧客名は undefined を返す（存在ごと隠す方針は router 側の allowed_tools フィルタで担保）。
 */
export async function loadCustomerConfig(customer: string): Promise<CustomerConfig | undefined> {
  if (cache.has(customer)) return cache.get(customer);

  const path = join(customersDir, customer, "config.yaml");
  let raw: unknown;
  try {
    raw = yaml.load(await readFile(path, "utf8"));
  } catch {
    return loadManagedConfig(customer);
  }

  const config = CustomerConfig.parse(raw);
  cache.set(customer, config);
  await projectToDb(config);
  return config;
}

/**
 * 管理者画面で追加したお店。変更・停止をすぐ反映するためキャッシュしない。
 * 停止中と、DBを確認できない時は「存在しない」扱いで拒否する。
 */
async function loadManagedConfig(customer: string): Promise<CustomerConfig | undefined> {
  if (!isGeneratedCustomerId(customer) || !process.env.DATABASE_URL) return undefined;
  try {
    const managed = await findManagedCustomerBySlug(customer);
    if (!managed || managed.suspendedAt) return undefined;
    return {
      customer,
      display_name: managed.displayName ?? undefined,
      mcp_path: `/mcp/${customer}`,
      allowed_tools: toolsForFeatures(managed.features),
      credentials: {},
      confirm_policy: { destructive: "dry_run_first" },
      audit: true,
    };
  } catch (err) {
    await log({
      trace_id: "customer_config",
      customer,
      phase: "managed_customer_load_failed",
      error_code: "UPSTREAM_DOWN",
      message: `${err instanceof Error ? err.message : String(err)} / hint: DATABASE_URL・Postgresの稼働・マイグレーションの適用を確認してください`,
    });
    return undefined;
  }
}

/**
 * YAMLを真実の源のまま維持し、Postgresの customers テーブルはダッシュボード用の
 * ベストエフォート射影として更新するだけ（§A）。DB未設定/DB障害でMCP/RESTを壊さない。
 */
async function projectToDb(config: CustomerConfig): Promise<void> {
  try {
    await upsertCustomer(config.customer, config.display_name ?? null);
  } catch {
    // DB未接続・未設定でも既存のMCP/REST機能は継続する
  }
}

export function clearCustomerConfigCache(): void {
  cache.clear();
}

/**
 * サーバー起動時に customers/ 配下を全件先読みしてDBへ射影する。
 * これが無いと「一度もMCP/RESTで呼ばれたことのない顧客」がDB上に存在せず、
 * ダッシュボード登録用の招待(npm run invite:create)を発行できないという
 * 鶏卵問題が起きる（実機確認済み）。DB未接続でも起動自体は失敗させない。
 */
export async function preloadAllCustomerConfigs(): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(customersDir);
  } catch {
    return;
  }
  await Promise.all(entries.map((name) => loadCustomerConfig(name)));
}
