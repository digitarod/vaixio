import { useCallback, useEffect, useState } from "react";
import { type ApiSettings, describeApiSettingsError, fetchApiSettings } from "../api/api-settings";
import { ApiGuideCard } from "../components/api/ApiGuideCard";
import { ApiTokensCard } from "../components/api/ApiTokensCard";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Card } from "../components/ui/Card";
import { CopyRow } from "../components/ui/CopyRow";
import { Spinner } from "../components/ui/Spinner";

/** プログラムやAIから呼び出すための設定。仕様: specs/api-settings.md */
export function ApiSettingsPage() {
  const [settings, setSettings] = useState<ApiSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => setSettings(await fetchApiSettings()), []);

  useEffect(() => {
    let cancelled = false;
    fetchApiSettings()
      .then((next) => !cancelled && setSettings(next))
      .catch((err: unknown) => !cancelled && setError(describeApiSettingsError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const baseUrl = window.location.origin;

  return (
    <section className="console-enter">
      <PageHeader eyebrow="API" title="API設定" description="GASなどのプログラムや、ClaudeなどのAIからVAIXIOを使うための設定です。" />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : settings === null ? (
        <Spinner label="API設定を読み込んでいます..." />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          <Card>
            <h2 className="text-base font-semibold text-[#28232e]">1. 接続に使う情報</h2>
            <dl className="mt-4 flex flex-col gap-3">
              <CopyRow label="呼び出し先のURL" value={baseUrl} />
              <CopyRow label="顧客ID" value={settings.customerId} />
            </dl>
          </Card>
          <ApiTokensCard settings={settings} onReload={reload} />
          <ApiGuideCard baseUrl={baseUrl} customerId={settings.customerId} />
        </div>
      )}
    </section>
  );
}
