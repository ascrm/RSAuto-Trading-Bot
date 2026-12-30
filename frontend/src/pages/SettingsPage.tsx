import { useEffect, useRef, useState } from "react";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import {
  fetchHealth,
  fetchSettings,
  fetchTradingSnapshot,
  testConnection,
  testLlmConnection,
  updateSettings,
} from "@/api/endpoints";
import { AccountConnectionSection } from "@/components/settings/AccountConnectionSection";
import { NotifySection } from "@/components/settings/NotifySection";
import {
  ADVANCED_STRATEGY_FIELDS,
  DEFAULT_SETTINGS_VALUES,
  FIELD_SECTION_MAP,
  NAV_ITEMS,
  buildFormValues,
  secretToSend,
  settingsSchema,
  type SectionId,
  type SettingsFormValues,
} from "@/components/settings/settingsSchema";
import { StrategyRiskSection } from "@/components/settings/StrategyRiskSection";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HelpTip } from "@/components/ui/tooltip";
import { switchMockMode } from "@/services/switchMockMode";
import { wsClient } from "@/services/wsClient";
import { useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore, type MockDisconnectMode } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { TestConnectionResponse, TestLlmResponse } from "@/types/ledger";
import type { TradingMode } from "@/types/trading";
import { cn } from "@/utils/cn";
import { toDec } from "@/utils/math";

export function SettingsPage() {
  const queryClient = useQueryClient();
  const focusTimerRef = useRef<number | null>(null);

  const [section, setSection] = useState<SectionId>("account");
  const [pendingSection, setPendingSection] = useState<SectionId | null>(null);
  const [showPaperKeys, setShowPaperKeys] = useState(false);
  const [advancedConnOpen, setAdvancedConnOpen] = useState(false);
  const [advancedStrategyOpen, setAdvancedStrategyOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResponse | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<TestLlmResponse | null>(null);
  const [endpointErrors, setEndpointErrors] = useState<{ rest?: string; ws?: string }>({});

  const mockMode = useSystemStore((s) => s.mockMode);
  const mockDisconnectMode = useSystemStore((s) => s.mockDisconnectMode);
  const restBaseUrl = useSystemStore((s) => s.restBaseUrl);
  const wsUrl = useSystemStore((s) => s.wsUrl);
  const setMockDisconnectMode = useSystemStore((s) => s.setMockDisconnectMode);
  const setEndpoints = useSystemStore((s) => s.setEndpoints);
  const setFatFingerUsd = useSystemStore((s) => s.setFatFingerUsd);
  const setSoundEnabled = useSystemStore((s) => s.setSoundEnabled);

  const health = useMarketStore((s) => s.health);
  const setHealth = useMarketStore((s) => s.setHealth);
  const wsStatus = useMarketStore((s) => s.wsStatus);

  const [localRest, setLocalRest] = useState(restBaseUrl);
  const [localWs, setLocalWs] = useState(wsUrl);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
  });

  const form = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: DEFAULT_SETTINGS_VALUES,
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    form.reset(buildFormValues(settingsQuery.data));
  }, [settingsQuery.data, form]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!form.formState.isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [form.formState.isDirty]);

  const watchMode = form.watch("mode") as TradingMode;
  const watchProxy = form.watch("proxy");
  const watchEnableS1 = form.watch("enable_s1_donchian");
  const watchPaperInit = form.watch("paper_initial_usdt");
  const watchPollSec = form.watch("poll_interval_sec");
  const watchFeeRatePct = form.watch("fee_rate_pct");

  const originalMode = settingsQuery.data?.mode ?? "PAPER";
  const needsLiveConfirm = watchMode === "LIVE" && originalMode !== "LIVE";
  const isDirty = form.formState.isDirty;
  const dirtyFields = form.formState.dirtyFields;
  const connDirty = Boolean(
    dirtyFields.mode ||
      dirtyFields.proxy ||
      dirtyFields.apiKey ||
      dirtyFields.apiSecret ||
      dirtyFields.testnetApiKey ||
      dirtyFields.testnetApiSecret ||
      dirtyFields.notifyWebhookUrl ||
      dirtyFields.optLlmBaseUrl ||
      dirtyFields.optLlmApiKey ||
      dirtyFields.optLlmModel ||
      dirtyFields.optLlmTimeoutSec
  );

  const handleSelectSection = (nextId: SectionId) => {
    if (nextId === section) return;
    if (isDirty) {
      setPendingSection(nextId);
      return;
    }
    setSection(nextId);
  };

  const handleResetForm = () => {
    if (!settingsQuery.data) return;
    form.reset(buildFormValues(settingsQuery.data));
    toast.info("已还原为上次保存的配置");
  };

  const onInvalid = (fieldErrors: FieldErrors<SettingsFormValues>) => {
    const keys = Object.keys(fieldErrors) as Array<keyof SettingsFormValues>;
    const firstKey = keys[0];
    if (!firstKey) return;
    setSection(FIELD_SECTION_MAP[firstKey] ?? "strategy_risk");
    if (firstKey === "proxy") setAdvancedConnOpen(true);
    if (keys.some((k) => ADVANCED_STRATEGY_FIELDS.includes(k))) {
      setAdvancedStrategyOpen(true);
    }
    const msg = fieldErrors[firstKey]?.message;
    toast.error(typeof msg === "string" ? `配置项有误：${msg}` : "存在非法配置项，请检查标红字段");
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      form.setFocus(firstKey);
    }, 30);
  };

  const handleSave = form.handleSubmit(async (values) => {
    if (needsLiveConfirm && values.confirmLiveText.trim().toUpperCase() !== "LIVE") {
      setSection("account");
      toast.error("切换到实盘 LIVE 模式前，请在确认框中输入 LIVE");
      return;
    }

    setSaving(true);
    try {
      const s1Pool = values.s1_pool_text
        .split(/[,\s;]+/)
        .map((s) => s.trim().replace("/", "").toUpperCase())
        .filter(Boolean);

      const saved = await updateSettings({
        mode: values.mode,
        confirmLiveText: needsLiveConfirm ? values.confirmLiveText.trim() : undefined,
        proxy: values.proxy.trim(),
        apiKey: secretToSend(values.apiKey),
        apiSecret: secretToSend(values.apiSecret),
        testnetApiKey: secretToSend(values.testnetApiKey),
        testnetApiSecret: secretToSend(values.testnetApiSecret),
        notifyWebhookUrl: secretToSend(values.notifyWebhookUrl),
        optLlmBaseUrl: values.optLlmBaseUrl.trim(),
        optLlmApiKey: secretToSend(values.optLlmApiKey),
        optLlmModel: values.optLlmModel.trim() || "deepseek-chat",
        optLlmTimeoutSec: values.optLlmTimeoutSec,
        config: {
          mode: values.mode,
          paper_initial_usdt: values.paper_initial_usdt,
          leverage: values.leverage,
          risk_per_trade_pct: values.risk_per_trade_pct,
          max_notional_equity_ratio: values.max_notional_equity_ratio,
          max_concurrent_positions: values.max_concurrent_positions,
          daily_max_loss_pct: values.daily_max_loss_pct,
          max_drawdown_pct: values.max_drawdown_pct,
          max_single_order_usdt: values.max_single_order_usdt,
          fat_finger_confirm_usdt: values.fat_finger_confirm_usdt,
          fee_rate: toDec(values.fee_rate_pct).div(100).toNumber(),
          slippage_rate: toDec(values.slippage_rate_pct).div(100).toNumber(),
          enable_s1_donchian: values.enable_s1_donchian,
          s1_enable_short: values.s1_enable_short,
          s1_min_quote_volume: toDec(values.s1_min_quote_volume_m)
            .mul(1_000_000)
            .toDecimalPlaces(0)
            .toNumber(),
          enable_s2a_squeeze_long: values.enable_s2a_squeeze_long,
          enable_s2b_exhaustion_short: values.enable_s2b_exhaustion_short,
          s2_min_quote_volume: toDec(values.s2_min_quote_volume_m)
            .mul(1_000_000)
            .toDecimalPlaces(0)
            .toNumber(),
          include_watchlist_in_scan: values.include_watchlist_in_scan,
          s1_pool: s1Pool,
          poll_interval_sec: values.poll_interval_sec,
          notify_on_fill: values.notify_on_fill,
          notify_on_stop_loss: values.notify_on_stop_loss,
          notify_on_disconnect: values.notify_on_disconnect,
          notify_on_error: values.notify_on_error,
          notify_sound: values.notify_sound,
        },
      });
      setSoundEnabled(values.notify_sound);
      setFatFingerUsd(values.fat_finger_confirm_usdt);
      queryClient.setQueryData(["settings"], saved);
      form.reset(buildFormValues(saved));
      if (useTradingStore.getState().mode !== saved.mode) {
        useTradingStore.setState({ mode: saved.mode });
      }
      void fetchTradingSnapshot()
        .then((snap) => useTradingStore.getState().applySnapshot(snap))
        .catch(() => undefined);
      if (saved.engineSynced === false) {
        toast.warning(saved.syncWarning || "配置已保存，但交易引擎未能实时同步，请检查引擎状态");
      } else {
        toast.success("配置已保存并下发");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存配置失败");
    } finally {
      setSaving(false);
    }
  }, onInvalid);

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      const res = await testConnection();
      setTestResult(res);
      toast[res.ok ? "success" : "warning"](
        res.ok ? "连通性测试通过" : "连通性测试存在异常项，请查看下方报告"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "测试连接失败");
    } finally {
      setTesting(false);
    }
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    try {
      const res = await testLlmConnection();
      setLlmTestResult(res);
      toast[res.ok ? "success" : "warning"](res.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "测试 AI 模型失败");
    } finally {
      setTestingLlm(false);
    }
  };

  const handleApplyClientEndpoints = () => {
    const rest = localRest.trim();
    const ws = localWs.trim();
    const nextErrors: { rest?: string; ws?: string } = {};
    if (rest && !/^https?:\/\//i.test(rest)) {
      nextErrors.rest = "REST URL 须以 http:// 或 https:// 开头（或留空）";
    }
    if (!/^wss?:\/\//i.test(ws)) {
      nextErrors.ws = "WebSocket URL 须以 ws:// 或 wss:// 开头";
    }
    setEndpointErrors(nextErrors);
    if (nextErrors.rest || nextErrors.ws) {
      toast.error(nextErrors.ws ?? nextErrors.rest ?? "网关地址格式有误");
      return;
    }
    setEndpoints(rest, ws);
    wsClient.reconnectNow();
    void queryClient.invalidateQueries();
    toast.success("本地网关地址已更新并触发重连");
  };

  const handleRefreshHealth = async () => {
    try {
      const h = await fetchHealth();
      setHealth(h);
      toast.success(`健康状态: ${h.status}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "拉取健康状态失败");
    }
  };

  const handleMockDisconnect = (mode: MockDisconnectMode) => {
    setMockDisconnectMode(mode);
    if (mode === "ONLINE") {
      useMarketStore.getState().setWsStatus("CONNECTED", 18);
      toast.success("已恢复 Mock 模拟在线");
    } else if (mode === "DISCONNECTED") {
      useMarketStore.getState().setWsStatus("DISCONNECTED", null);
      toast.warning("已模拟 WS 断开，盘面开仓与策略启动已锁定");
    } else {
      useMarketStore.getState().setWsStatus("STALE", null);
      toast.warning("已模拟 WS 行情超时（STALE）");
    }
  };

  const activeNav = NAV_ITEMS.find((i) => i.id === section);

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-canvas">
      <nav className="flex w-[196px] shrink-0 flex-col gap-1 border-r border-line bg-panel p-2.5">
        <div className="px-2.5 py-1.5 text-xs font-semibold text-muted">系统设置</div>
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => handleSelectSection(id)}
            className={cn(
              "flex items-center gap-2 rounded-md border-l-2 px-3 py-2 text-left text-[13px] font-medium transition-colors",
              section === id
                ? "border-accent bg-accent/10 text-ink"
                : "border-transparent text-muted hover:bg-hover/60 hover:text-ink"
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <form onSubmit={handleSave} noValidate className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="shrink-0 border-b border-line bg-panel px-6">
          <div className="mx-auto flex h-12 w-full max-w-5xl items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">{activeNav?.label}</h2>
              {activeNav?.subtitle ? <HelpTip content={activeNav.subtitle} /> : null}
              {isDirty ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-warn">
                  <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                  未保存
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {isDirty ? (
                <Button type="button" variant="outline" size="sm" onClick={handleResetForm}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  还原
                </Button>
              ) : null}
              <Button
                type="submit"
                size="sm"
                variant={isDirty ? "default" : "secondary"}
                disabled={!isDirty || settingsQuery.isLoading}
                loading={saving}
              >
                {!saving ? <Save className="h-3.5 w-3.5" /> : null}
                {saving ? "保存中…" : "保存设置"}
              </Button>
            </div>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto w-full max-w-5xl space-y-6">
            {section === "account" ? (
              <AccountConnectionSection
                form={form}
                watchMode={watchMode}
                watchProxy={watchProxy}
                needsLiveConfirm={needsLiveConfirm}
                connDirty={connDirty}
                showPaperKeys={showPaperKeys}
                onTogglePaperKeys={() => setShowPaperKeys((v) => !v)}
                advancedConnOpen={advancedConnOpen}
                onToggleAdvancedConn={() => setAdvancedConnOpen((v) => !v)}
                testing={testing}
                testResult={testResult}
                onTestConnection={() => void handleTestConnection()}
                testingLlm={testingLlm}
                llmTestResult={llmTestResult}
                onTestLlm={() => void handleTestLlm()}
                localRest={localRest}
                localWs={localWs}
                endpointErrors={endpointErrors}
                onChangeLocalRest={(v) => {
                  setLocalRest(v);
                  if (endpointErrors.rest) {
                    setEndpointErrors((p) => ({ ...p, rest: undefined }));
                  }
                }}
                onChangeLocalWs={(v) => {
                  setLocalWs(v);
                  if (endpointErrors.ws) {
                    setEndpointErrors((p) => ({ ...p, ws: undefined }));
                  }
                }}
                onApplyClientEndpoints={handleApplyClientEndpoints}
                mockMode={mockMode}
                mockDisconnectMode={mockDisconnectMode}
                onToggleMockMode={(checked) => {
                  switchMockMode(checked, queryClient);
                  toast.info(checked ? "已切换至 Mock 仿真模式" : "已切回真实后端模式");
                }}
                onMockDisconnect={handleMockDisconnect}
                wsStatus={wsStatus}
                health={health}
                settingsData={settingsQuery.data}
                onRefreshHealth={() => void handleRefreshHealth()}
              />
            ) : null}

            {section === "strategy_risk" ? (
              <StrategyRiskSection
                form={form}
                activeProfileId={settingsQuery.data?.config?.active_s1_profile_id}
                watchEnableS1={watchEnableS1}
                watchPaperInit={watchPaperInit}
                watchPollSec={watchPollSec}
                watchFeeRatePct={watchFeeRatePct}
                advancedStrategyOpen={advancedStrategyOpen}
                onToggleAdvancedStrategy={() => setAdvancedStrategyOpen((v) => !v)}
              />
            ) : null}

            {section === "notify" ? <NotifySection form={form} /> : null}
          </div>
        </div>
      </form>

      <Dialog
        open={pendingSection !== null}
        onOpenChange={(open) => !open && setPendingSection(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>存在未保存的更改</DialogTitle>
            <DialogDescription>
              切换至其他设置分区将丢失当前尚未保存的修改，是否放弃更改？
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPendingSection(null)}>
              留下继续编辑
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (settingsQuery.data) {
                  form.reset(buildFormValues(settingsQuery.data));
                }
                if (pendingSection) setSection(pendingSection);
                setPendingSection(null);
              }}
            >
              放弃更改
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
