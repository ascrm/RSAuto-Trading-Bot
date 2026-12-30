import { Controller, type UseFormReturn } from "react-hook-form";
import { ChevronDown, ChevronRight, RefreshCw, Wifi } from "lucide-react";
import type { SettingsFormValues } from "@/components/settings/settingsSchema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "@/components/ui/tooltip";
import type { MockDisconnectMode } from "@/stores/useSystemStore";
import type {
  SettingsResponse,
  TestConnectionResponse,
  TestLlmResponse,
} from "@/types/ledger";
import type { HealthStatus } from "@/types/market";
import type { TradingMode, WsStatus } from "@/types/trading";
import { formatFullTime, formatStreamState, formatWsStatus } from "@/utils/format";

export interface AccountConnectionSectionProps {
  form: UseFormReturn<SettingsFormValues>;
  watchMode: TradingMode;
  watchProxy: string;
  needsLiveConfirm: boolean;
  connDirty: boolean;
  showPaperKeys: boolean;
  onTogglePaperKeys: () => void;
  advancedConnOpen: boolean;
  onToggleAdvancedConn: () => void;
  testing: boolean;
  testResult: TestConnectionResponse | null;
  onTestConnection: () => void;
  testingLlm: boolean;
  llmTestResult: TestLlmResponse | null;
  onTestLlm: () => void;
  localRest: string;
  localWs: string;
  endpointErrors: { rest?: string; ws?: string };
  onChangeLocalRest: (v: string) => void;
  onChangeLocalWs: (v: string) => void;
  onApplyClientEndpoints: () => void;
  mockMode: boolean;
  mockDisconnectMode: MockDisconnectMode;
  onToggleMockMode: (checked: boolean) => void;
  onMockDisconnect: (mode: MockDisconnectMode) => void;
  wsStatus: WsStatus;
  health: HealthStatus | null;
  settingsData?: SettingsResponse;
  onRefreshHealth: () => void;
}

export function AccountConnectionSection({
  form,
  watchMode,
  watchProxy,
  needsLiveConfirm,
  connDirty,
  showPaperKeys,
  onTogglePaperKeys,
  advancedConnOpen,
  onToggleAdvancedConn,
  testing,
  testResult,
  onTestConnection,
  testingLlm,
  llmTestResult,
  onTestLlm,
  localRest,
  localWs,
  endpointErrors,
  onChangeLocalRest,
  onChangeLocalWs,
  onApplyClientEndpoints,
  mockMode,
  mockDisconnectMode,
  onToggleMockMode,
  onMockDisconnect,
  wsStatus,
  health,
  settingsData,
  onRefreshHealth,
}: AccountConnectionSectionProps) {
  const errors = form.formState.errors;

  return (
    <>
      <section className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-[260px] space-y-1.5">
            <label className="text-xs font-medium text-muted">运行环境</label>
            <Controller
              control={form.control}
              name="mode"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PAPER">模拟盘 (PAPER)</SelectItem>
                    <SelectItem value="TESTNET">测试网 (TESTNET)</SelectItem>
                    <SelectItem value="LIVE">实盘 (LIVE · 谨慎)</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </div>

          <Button
            type="button"
            variant="secondary"
            onClick={onTestConnection}
            loading={testing}
          >
            {!testing ? <Wifi className="h-3.5 w-3.5" /> : null}
            {testing ? "检测中…" : "测试连接"}
          </Button>
          {connDirty ? (
            <span className="pb-2 text-xs text-warn">
              测试使用已保存配置，请先保存修改
            </span>
          ) : null}
        </div>

        {testResult ? (
          <div className="space-y-2 rounded-md border border-line bg-panel p-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant={testResult.ok ? "up" : "down"}>
                {testResult.ok ? "总体通过" : "存在异常"}
              </Badge>
              <span className="num text-muted">
                RTT {testResult.binanceRttMs ?? "--"} ms
              </span>
              <span className="num text-muted">
                时钟偏移 {testResult.clockDriftMs ?? "--"} ms
              </span>
              <span className="text-muted">
                API 鉴权：
                {testResult.apiAuthOk === null
                  ? "未配置"
                  : testResult.apiAuthOk
                    ? "正常"
                    : "失败"}
              </span>
              <span className="text-muted">
                Webhook：
                {testResult.webhookOk === null
                  ? "未配置"
                  : testResult.webhookOk
                    ? "正常"
                    : "失败"}
              </span>
            </div>
            {testResult.messages.length > 0 ? (
              <ul className="list-inside list-disc space-y-0.5 text-muted">
                {testResult.messages.map((m, idx) => (
                  <li key={idx}>{m}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {needsLiveConfirm ? (
          <div className="space-y-2 rounded-md border border-down/50 bg-down/10 p-3.5">
            <div className="text-sm font-medium text-down">
              危险操作：正在切换到实盘（LIVE）模式
            </div>
            <p className="text-xs text-muted">
              请输入大写 <strong className="num text-ink">LIVE</strong> 确认切换。切换前请先完成测试连接并核对风控阈值。
            </p>
            <Input
              placeholder="输入 LIVE 以确认"
              className="num max-w-[200px]"
              {...form.register("confirmLiveText")}
            />
          </div>
        ) : null}

        {watchMode === "PAPER" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>当前为本地模拟盘，无需配置交易所 API 密钥。</span>
              <button
                type="button"
                onClick={onTogglePaperKeys}
                className="text-accent-soft hover:underline"
              >
                {showPaperKeys ? "收起密钥输入" : "展开预填 API 密钥"}
              </button>
            </div>
            {showPaperKeys ? (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">测试网 API Key</label>
                  <Input
                    placeholder="未配置（留空保持原值）"
                    className="num"
                    {...form.register("testnetApiKey")}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">测试网 API Secret</label>
                  <Input
                    passwordToggle
                    placeholder="未配置（留空保持原值）"
                    className="num"
                    {...form.register("testnetApiSecret")}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">实盘 API Key</label>
                  <Input
                    placeholder="未配置（留空保持原值）"
                    className="num"
                    {...form.register("apiKey")}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">实盘 API Secret</label>
                  <Input
                    passwordToggle
                    placeholder="未配置（留空保持原值）"
                    className="num"
                    {...form.register("apiSecret")}
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {watchMode === "TESTNET" ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted">测试网 API Key</label>
              <Input
                placeholder="未配置，留空保持原值"
                className="num"
                {...form.register("testnetApiKey")}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted">测试网 API Secret</label>
              <Input
                passwordToggle
                placeholder="未配置，留空保持原值"
                className="num"
                {...form.register("testnetApiSecret")}
              />
            </div>
          </div>
        ) : null}

        {watchMode === "LIVE" ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted">实盘 API Key</label>
              <Input
                placeholder="未配置，留空保持原值"
                className="num"
                {...form.register("apiKey")}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted">实盘 API Secret</label>
              <Input
                passwordToggle
                placeholder="未配置，留空保持原值"
                className="num"
                {...form.register("apiSecret")}
              />
            </div>
          </div>
        ) : null}
      </section>

      <section className="border-t border-line pt-4">
        <button
          type="button"
          onClick={onToggleAdvancedConn}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
            {advancedConnOpen ? (
              <ChevronDown className="h-4 w-4 text-muted" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted" />
            )}
            高级连接与调试
          </span>
        </button>

        {!advancedConnOpen ? (
          <p className="num mt-1 pl-5 text-xs text-muted">
            代理 {watchProxy.trim() || "未配置"} · WS {formatWsStatus(wsStatus)} ·{" "}
            {mockMode ? "Mock 离线演示" : "真实后端模式"}
          </p>
        ) : (
          <div className="mt-4 space-y-6">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold text-muted">AI 优化诊断模型</h3>
                  <HelpTip content="OpenAI 兼容接口，密钥仅存本地 .env 文件。" />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  loading={testingLlm}
                  onClick={onTestLlm}
                >
                  {!testingLlm ? <Wifi className="h-3 w-3" /> : null}
                  测试 AI 模型
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">API Base URL</label>
                  <Input
                    placeholder="https://api.deepseek.com/v1"
                    className="num"
                    {...form.register("optLlmBaseUrl")}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1">
                    <label className="text-xs font-medium text-muted">API Key</label>
                    <HelpTip content="脱敏回显，留空保存将保留原值。" />
                  </div>
                  <Input
                    passwordToggle
                    placeholder="未配置"
                    className="num"
                    {...form.register("optLlmApiKey")}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">模型名称</label>
                  <Input
                    placeholder="deepseek-chat / deepseek-reasoner"
                    className="num"
                    {...form.register("optLlmModel")}
                  />
                </div>
                <FormField label="请求超时 (秒)" error={errors.optLlmTimeoutSec?.message}>
                  <Controller
                    control={form.control}
                    name="optLlmTimeoutSec"
                    render={({ field }) => (
                      <NumberInput
                        value={field.value}
                        onValueChange={(val) => field.onChange(val)}
                        min={10}
                        max={300}
                        integer
                        unit="秒"
                      />
                    )}
                  />
                </FormField>
              </div>
              {llmTestResult ? (
                <div className="flex flex-wrap items-center gap-2 rounded border border-line bg-elevated/40 px-3 py-2 text-xs">
                  <Badge variant={llmTestResult.ok ? "up" : "down"}>
                    {llmTestResult.ok ? "AI 连通正常" : "AI 连接异常"}
                  </Badge>
                  <span className="num text-muted">{llmTestResult.message}</span>
                </div>
              ) : null}
            </div>

            <div className="space-y-3 border-t border-line-subtle pt-4">
              <h3 className="text-xs font-semibold text-muted">网络与前端网关</h3>
              <div className="max-w-md space-y-1.5">
                <label className="text-xs font-medium text-muted">HTTP 代理地址</label>
                <Input
                  placeholder="如 http://127.0.0.1:7890"
                  className="num"
                  {...form.register("proxy")}
                />
              </div>

              <div className="space-y-2 border-t border-line-subtle pt-3">
                <div className="flex items-center gap-1 text-[11px] text-muted">
                  <span>浏览器本地网关覆盖</span>
                  <HelpTip content="仅对本机浏览器生效；REST URL 留空时默认走 Vite 代理。" />
                </div>
                <div className="flex flex-wrap items-start gap-3">
                  <FormField
                    label="REST Base URL"
                    error={endpointErrors.rest}
                    className="min-w-[220px] flex-1"
                  >
                    <Input
                      value={localRest}
                      onChange={(e) => onChangeLocalRest(e.target.value)}
                      placeholder="留空或如 http://127.0.0.1:8000"
                      invalid={Boolean(endpointErrors.rest)}
                      className="num"
                    />
                  </FormField>

                  <FormField
                    label="WebSocket URL"
                    error={endpointErrors.ws}
                    className="min-w-[220px] flex-1"
                  >
                    <Input
                      value={localWs}
                      onChange={(e) => onChangeLocalWs(e.target.value)}
                      placeholder="ws://127.0.0.1:8000/ws"
                      invalid={Boolean(endpointErrors.ws)}
                      className="num"
                    />
                  </FormField>

                  <div className="pt-[22px]">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={onApplyClientEndpoints}
                    >
                      应用地址并重连
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2 border-t border-line-subtle pt-4">
              <h3 className="text-xs font-semibold text-muted">离线演示与断线调试</h3>
              <div className="flex items-center justify-between gap-4 py-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-medium text-ink">
                    前端 Mock 离线调试模式
                  </span>
                  <HelpTip content="开启后无需启动后端或 Redis，切换时将自动刷新自选与行情缓存。" />
                </div>
                <Switch checked={mockMode} onCheckedChange={onToggleMockMode} />
              </div>

              {mockMode ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-2.5">
                  <span className="text-xs text-warn">模拟行情断线 / 超时</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["ONLINE", "正常在线"],
                        ["DISCONNECTED", "模拟 WS 断开"],
                        ["STALE", "模拟 WS 超时"],
                      ] as const
                    ).map(([modeKey, label]) => (
                      <Button
                        key={modeKey}
                        type="button"
                        size="xs"
                        variant={mockDisconnectMode === modeKey ? "warn" : "outline"}
                        onClick={() => onMockDisconnect(modeKey)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="space-y-3 border-t border-line-subtle pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-muted">服务心跳与基础设施诊断</h3>
                <Button type="button" variant="outline" size="xs" onClick={onRefreshHealth}>
                  <RefreshCw className="h-3 w-3" />
                  立即检测
                </Button>
              </div>

              <div className="grid gap-4 text-sm md:grid-cols-3">
                <div className="space-y-1">
                  <div className="text-xs text-muted">前端 WS 状态</div>
                  <Badge
                    variant={
                      wsStatus === "CONNECTED"
                        ? "up"
                        : wsStatus === "STALE"
                          ? "warn"
                          : "down"
                    }
                  >
                    {formatWsStatus(wsStatus)}
                  </Badge>
                </div>
                <div className="space-y-1">
                  <div className="text-xs text-muted">后端引擎心跳</div>
                  <div className="flex items-center gap-2">
                    <Badge variant={health?.engineAlive ? "up" : "down"}>
                      {health?.engineAlive ? "在线" : "离线"}
                    </Badge>
                    <span className="num text-xs text-muted">
                      {formatFullTime(health?.lastEngineHeartbeatTs)}
                    </span>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-xs text-muted">行情流 / 私有流</div>
                  <div className="num text-xs text-ink">
                    现货：{formatStreamState(health?.wsSpot)} · 永续：
                    {formatStreamState(health?.wsFutures)} · 私有：
                    {formatStreamState(health?.wsPrivate)}
                  </div>
                </div>
              </div>

              <div className="num border-t border-line-subtle pt-2 text-xs text-muted">
                Redis: {settingsData?.redisUrl ?? "--"} · Gateway:{" "}
                {settingsData?.gatewayHost ?? "--"}:{settingsData?.gatewayPort ?? "--"}
              </div>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
