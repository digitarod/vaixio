import { Card } from "../ui/Card";
import { CopyRow } from "../ui/CopyRow";

/** 投稿はせず、使えるツールの一覧を取るだけの見本。トークンは直接書かず、スクリプト プロパティから読む。 */
const GAS_SAMPLE = `function vaixioTest() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty("VAIXIO_BASE_URL") + "/v1/customers/" +
    p.getProperty("VAIXIO_CUSTOMER_ID") + "/tools";
  var res = UrlFetchApp.fetch(url, {
    headers: { Authorization: "Bearer " + p.getProperty("VAIXIO_TOKEN") },
    muteHttpExceptions: true
  });
  Logger.log(res.getResponseCode() + " " + res.getContentText());
}`;

/** 使い方の見本（specs/api-settings.md §3）。 */
export function ApiGuideCard({ baseUrl, customerId }: { baseUrl: string; customerId: string }) {
  const mcpUrl = `${baseUrl}/mcp/${customerId}`;
  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">3. 使い方</h2>

      <h3 className="mt-5 text-sm font-semibold text-[#28232e]">GASから呼び出す</h3>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6 text-[#5c5663]">
        <li>GASの「プロジェクトの設定」を開き、一番下の「スクリプト プロパティ」に次の3つを追加します。
          <ul className="my-1 list-disc pl-5">
            <li><code className="text-xs">VAIXIO_BASE_URL</code>: 呼び出し先のURL</li>
            <li><code className="text-xs">VAIXIO_CUSTOMER_ID</code>: 顧客ID</li>
            <li><code className="text-xs">VAIXIO_TOKEN</code>: 発行したトークン</li>
          </ul>
        </li>
        <li>下の見本を貼り付けて実行します。ログに「200」と出れば、つながっています。投稿はされません。</li>
      </ol>
      <dl className="mt-3"><CopyRow label="接続を確かめる見本" value={GAS_SAMPLE} /></dl>

      <h3 className="mt-7 text-sm font-semibold text-[#28232e]">AI（MCP）から使う</h3>
      <p className="mt-2 text-sm leading-6 text-[#5c5663]">
        MCPに対応したAIに、次の接続先と、<code className="text-xs">Authorization: Bearer 発行したトークン</code> のヘッダーを設定します。
      </p>
      <dl className="mt-3 flex flex-col gap-3">
        <CopyRow label="MCPの接続先" value={mcpUrl} />
        <CopyRow
          label="Claude Codeで追加するコマンド"
          value={`claude mcp add --transport http vaixio ${mcpUrl} --header "Authorization: Bearer 発行したトークン"`}
        />
      </dl>
    </Card>
  );
}
