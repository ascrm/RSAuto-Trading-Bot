import { useEffect, useRef, useState } from "react";
import { Controller, useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Wifi,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { StrategyName } from "@/constants/strategies";
import {
  fetchHealth,
  fetchSettings,
  fetchTradingSnapshot,
  testConnection,
  testLlmConnection,
  updateSettings,
} from "@/api/endpoints";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { switchMockMode } from "@/services/switchMockMode";
import { wsClient } from "@/services/wsClient";
import { useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore, type MockDisconnectMode } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { SettingsResponse, TestConnectionResponse, TestLlmResponse } from "@/types/ledger";
import type { TradingMode } from "@/types/trading";
import { cn } from "@/utils/cn";
import { formatFullTime, formatStreamState, formatWsStatus } from "@/utils/format";
import { toDec } from "@/utils/math";

type SectionId = "account" | "strategy_risk" | "notify";

const settingsSchema = z.object({
  mode: z.enum(["PAPER", "TESTNET", "LIVE"]),
  confirmLiveText: z.string(),
  proxy: z.string(),
  apiKey: z.string(),
  apiSecret: z.string(),
  testnetApiKey: z.string(),
  testnetApiSecret: z.string(),
  notifyWebhookUrl: z.string(),
  optLlmBaseUrl: z.string(),
  optLlmApiKey: z.string(),
  optLlmModel: z.string(),
  optLlmTimeoutSec: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(10, "超时范围 10–300 秒")
    .max(300, "超时范围 10–300 秒"),
  paper_initial_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(10, "模拟盘初始本金至少 10 USDT"),
  leverage: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("杠杆须为整数")
    .min(1, "杠杆范围 1–10x")
    .max(10, "杠杆范围 1–10x"),
  risk_per_trade_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0.2, "单笔风险比例范围 0.2–10%")
    .max(10, "单笔风险比例范围 0.2–10%"),
  max_notional_equity_ratio: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0.1, "仓位/净值比范围 0.1–3")
    .max(3, "仓位/净值比范围 0.1–3"),
  max_concurrent_positions: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(1, "持仓数范围 1–10")
    .max(10, "持仓数范围 1–10"),
  daily_max_loss_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(1, "单日最大亏损范围 1–30%")
    .max(30, "单日最大亏损范围 1–30%"),
  max_drawdown_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(5, "最大回撤急停范围 5–60%")
    .max(60, "最大回撤急停范围 5–60%"),
  max_single_order_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(10, "单笔名义上限至少 10 USDT"),
  fat_finger_confirm_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "胖手指阈值不能为负数"),
  fee_rate_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "手续费率范围 0–2%")
    .max(2, "手续费率范围 0–2%"),
  slippage_rate_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "滑点率范围 0–2%")
    .max(2, "滑点率范围 0–2%"),
  enable_s1_donchian: z.boolean(),
  s1_enable_short: z.boolean(),
  s1_min_quote_volume_m: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "成交额不能为负数"),
  enable_s2a_squeeze_long: z.boolean(),
  enable_s2b_exhaustion_short: z.boolean(),
  s2_min_quote_volume_m: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "成交额不能为负数"),
  include_watchlist_in_scan: z.boolean(),
  s1_pool_text: z.string(),
  poll_interval_sec: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(10, "扫描间隔范围 10–300 秒")
    .max(300, "扫描间隔范围 10–300 秒"),
  notify_on_fill: z.boolean(),
  notify_on_stop_loss: z.boolean(),
  notify_on_disconnect: z.boolean(),
  notify_on_error: z.boolean(),
  notify_sound: z.boolean(),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;

const FIELD_SECTION_MAP: Partial<Record<keyof SettingsFormValues, SectionId>> = {
  mode: "account",
  confirmLiveText: "account",
  proxy: "account",
  apiKey: "account",
  apiSecret: "account",
  testnetApiKey: "account",
  testnetApiSecret: "account",
  optLlmBaseUrl: "account",
  optLlmApiKey: "account",
  optLlmModel: "account",
  optLlmTimeoutSec: "account",
  notifyWebhookUrl: "notify",
};

const ADVANCED_STRATEGY_FIELDS: Array<keyof SettingsFormValues> = [
  "paper_initial_usdt",
  "max_notional_equity_ratio",
  "max_single_order_usdt",
  "fee_rate_pct",
  "slippage_rate_pct",
  "s1_min_quote_volume_m",
  "s2_min_quote_volume_m",
  "poll_interval_sec",
  "s1_pool_text",
];

const NAV_ITEMS: Array<{
  id: SectionId;
  label: string;
  subtitle: string;
  icon: typeof KeyRound;
}> = [
  {
    id: "account",
    label: "账户与连接",
    subtitle: "密钥与代理均以脱敏占位符回显；留空或未修改时保存将保留原值。",
    icon: KeyRound,
  },
  {
    id: "strategy_risk",
    label: "策略与风控",
    subtitle: "配置交易策略开关、核心风控红线及底层扫描模拟参数。",
    icon: ShieldAlert,
  },
  {
    id: "notify",
    label: "告警通知",
    subtitle: "配置告警 Webhook 推送地址与各类事件提醒开关。",
    icon: Bell,
  },
];

function secretToSend(raw: string): string | undefined {
  const val = raw.trim();
  if (!val || val.includes("****")) return undefined;
  return val;
}

function buildFormValues(data: SettingsResponse): SettingsFormValues {
  const c = data.config;
  return {
    mode: data.mode,
    confirmLiveText: "",
    proxy: data.proxy,
    apiKey: data.apiKeyMasked,
    apiSecret: data.apiSecretMasked,
    testnetApiKey: data.testnetApiKeyMasked,
    testnetApiSecret: data.testnetApiSecretMasked,
    notifyWebhookUrl: data.notifyWebhookUrlMasked,
    optLlmBaseUrl: data.optLlmBaseUrl ?? "",
    optLlmApiKey: data.optLlmApiKeyMasked ?? "",
    optLlmModel: data.optLlmModel ?? "deepseek-chat",
    optLlmTimeoutSec: data.optLlmTimeoutSec ?? 90,
    paper_initial_usdt: c.paper_initial_usdt,
    leverage: c.leverage,
    risk_per_trade_pct: c.risk_per_trade_pct,
    max_notional_equity_ratio: c.max_notional_equity_ratio,
    max_concurrent_positions: c.max_concurrent_positions,
    daily_max_loss_pct: c.daily_max_loss_pct,
    max_drawdown_pct: c.max_drawdown_pct,
    max_single_order_usdt: c.max_single_order_usdt,
    fat_finger_confirm_usdt: c.fat_finger_confirm_usdt,
    fee_rate_pct: Number(toDec(c.fee_rate).mul(100).toFixed(4)),
    slippage_rate_pct: Number(toDec(c.slippage_rate).mul(100).toFixed(4)),
    enable_s1_donchian: c.enable_s1_donchian,
    s1_enable_short: c.s1_enable_short,
    s1_min_quote_volume_m: Number(toDec(c.s1_min_quote_volume).div(1_000_000).toFixed(2)),
    enable_s2a_squeeze_long: c.enable_s2a_squeeze_long,
    enable_s2b_exhaustion_short: c.enable_s2b_exhaustion_short,
    s2_min_quote_volume_m: Number(toDec(c.s2_min_quote_volume).div(1_000_000).toFixed(2)),
    include_watchlist_in_scan: c.include_watchlist_in_scan,
    s1_pool_text: (c.s1_pool ?? []).join(","),
    poll_interval_sec: c.poll_interval_sec,
    notify_on_fill: c.notify_on_fill,
    notify_on_stop_loss: c.notify_on_stop_loss,
    notify_on_disconnect: c.notify_on_disconnect,
    notify_on_error: c.notify_on_error,
    notify_sound: c.notify_sound,
  };
}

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
    defaultValues: {
      mode: "PAPER",
      confirmLiveText: "",
      proxy: "",
      apiKey: "",
      apiSecret: "",
      testnetApiKey: "",
      testnetApiSecret: "",
      notifyWebhookUrl: "",
      optLlmBaseUrl: "",
      optLlmApiKey: "",
      optLlmModel: "deepseek-chat",
      optLlmTimeoutSec: 90,
      paper_initial_usdt: 500,
      leverage: 3,
      risk_per_trade_pct: 2,
      max_notional_equity_ratio: 0.8,
      max_concurrent_positions: 3,
      daily_max_loss_pct: 6,
      max_drawdown_pct: 20,
      max_single_order_usdt: 500,
      fat_finger_confirm_usdt: 200,
      fee_rate_pct: 0.05,
      slippage_rate_pct: 0.08,
      enable_s1_donchian: true,
      s1_enable_short: true,
      s1_min_quote_volume_m: 100,
      enable_s2a_squeeze_long: true,
      enable_s2b_exhaustion_short: true,
      s2_min_quote_volume_m: 30,
      include_watchlist_in_scan: true,
      s1_pool_text: "BTCUSDT,ETHUSDT,SOLUSDT",
      poll_interval_sec: 30,
      notify_on_fill: true,
      notify_on_stop_loss: true,
      notify_on_disconnect: true,
      notify_on_error: true,
      notify_sound: false,
    },
  });

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    form.reset(buildFormValues(data));
  }, [settingsQuery.data, form]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
  }, []);

  // 存在未保存修改时提示浏览器防误关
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
  const errors = form.formState.errors;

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
    const targetSection = FIELD_SECTION_MAP[firstKey] ?? "strategy_risk";
    setSection(targetSection);
    if (firstKey === "proxy") {
      setAdvancedConnOpen(true);
    }
    if (keys.some((k) => ADVANCED_STRATEGY_FIELDS.includes(k))) {
      setAdvancedStrategyOpen(true);
    }
    const msg = fieldErrors[firstKey]?.message;
    toast.error(typeof msg === "string" ? `配置项有误：${msg}` : "存在非法配置项，请检查标红字段");
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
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
          s1_min_quote_volume: toDec(values.s1_min_quote_volume_m).mul(1_000_000).toDecimalPlaces(0).toNumber(),
          enable_s2a_squeeze_long: values.enable_s2a_squeeze_long,
          enable_s2b_exhaustion_short: values.enable_s2b_exhaustion_short,
          s2_min_quote_volume: toDec(values.s2_min_quote_volume_m).mul(1_000_000).toDecimalPlaces(0).toNumber(),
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
      if (res.ok) {
        toast.success("连通性测试通过");
      } else {
        toast.warning("连通性测试存在异常项，请查看下方报告");
      }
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
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.warning(res.message);
      }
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

  const switchRow = (
    name:
      | "enable_s1_donchian"
      | "s1_enable_short"
      | "enable_s2a_squeeze_long"
      | "enable_s2b_exhaustion_short"
      | "include_watchlist_in_scan"
      | "notify_on_fill"
      | "notify_on_stop_loss"
      | "notify_on_disconnect"
      | "notify_on_error"
      | "notify_sound",
    label: string,
    opts?: { desc?: string; disabled?: boolean; indent?: boolean }
  ) => (
    <div
      className={cn(
        "flex items-center justify-between gap-4 py-3",
        opts?.indent && "pl-6",
        opts?.disabled && "opacity-45"
      )}
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        {opts?.desc ? <div className="mt-0.5 text-xs text-muted">{opts.desc}</div> : null}
      </div>
      <Controller
        control={form.control}
        name={name}
        render={({ field }) => (
          <Switch
            checked={field.value}
            disabled={opts?.disabled}
            onCheckedChange={field.onChange}
          />
        )}
      />
    </div>
  );

  const numField = (
    name:
      | "paper_initial_usdt"
      | "leverage"
      | "risk_per_trade_pct"
      | "max_notional_equity_ratio"
      | "max_concurrent_positions"
      | "daily_max_loss_pct"
      | "max_drawdown_pct"
      | "max_single_order_usdt"
      | "fat_finger_confirm_usdt"
      | "fee_rate_pct"
      | "slippage_rate_pct"
      | "s1_min_quote_volume_m"
      | "s2_min_quote_volume_m"
      | "poll_interval_sec",
    label: string,
    opts?: {
      step?: number;
      min?: number;
      max?: number;
      unit?: string;
      integer?: boolean;
      stepper?: boolean;
      hint?: string;
    }
  ) => {
    const errMsg = errors[name]?.message;
    return (
      <FormField
        label={label}
        extra={opts?.hint ? <span className="num">{opts.hint}</span> : undefined}
        error={errMsg}
      >
        <Controller
          control={form.control}
          name={name}
          render={({ field }) => (
            <NumberInput
              value={field.value}
              onValueChange={(val) => field.onChange(val)}
              onBlur={field.onBlur}
              name={field.name}
              step={opts?.step}
              min={opts?.min}
              max={opts?.max}
              unit={opts?.unit}
              integer={opts?.integer}
              stepper={opts?.stepper}
              invalid={Boolean(errMsg)}
            />
          )}
        />
      </FormField>
    );
  };

  const activeNav = NAV_ITEMS.find((i) => i.id === section);

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-canvas">
      {/* 左侧 3 区导航 */}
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

      {/* 右侧表单容器：吸顶保存栏 + 居中宽版正文 */}
      <form onSubmit={handleSave} noValidate className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="shrink-0 border-b border-line bg-panel px-6">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-ink">{activeNav?.label}</h2>
                {isDirty ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-warn">
                    <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                    未保存更改
                  </span>
                ) : null}
              </div>
              <p className="truncate text-[11px] text-muted">{activeNav?.subtitle}</p>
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
              <>
                {/* 常用区：运行环境 + 测试连接 + 按模式显露密钥 */}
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
                      onClick={handleTestConnection}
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

                  {/* 按运行环境智能显露 API 密钥 */}
                  {watchMode === "PAPER" ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span>当前为本地模拟盘，无需配置交易所 API 密钥。</span>
                        <button
                          type="button"
                          onClick={() => setShowPaperKeys((v) => !v)}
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

                {/* 折叠区：高级连接与调试 */}
                <section className="border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={() => setAdvancedConnOpen((v) => !v)}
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
                      {/* 小节 1：网络与前端网关 */}
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-muted">AI 优化诊断模型（OpenAI 兼容，密钥仅存 .env）</h3>
                          <Button type="button" variant="secondary" size="xs" loading={testingLlm} onClick={handleTestLlm}>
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
                            <label className="text-xs font-medium text-muted">API Key（脱敏回显，留空保留）</label>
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
                          <div className="text-[11px] text-muted">
                            浏览器本地网关覆盖（仅本机浏览器生效）
                          </div>
                          <div className="flex flex-wrap items-start gap-3">
                            <FormField
                              label="REST Base URL"
                              hint="留空走 Vite 代理"
                              error={endpointErrors.rest}
                              className="min-w-[220px] flex-1"
                            >
                              <Input
                                value={localRest}
                                onChange={(e) => {
                                  setLocalRest(e.target.value);
                                  if (endpointErrors.rest) {
                                    setEndpointErrors((p) => ({ ...p, rest: undefined }));
                                  }
                                }}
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
                                onChange={(e) => {
                                  setLocalWs(e.target.value);
                                  if (endpointErrors.ws) {
                                    setEndpointErrors((p) => ({ ...p, ws: undefined }));
                                  }
                                }}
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
                                onClick={handleApplyClientEndpoints}
                              >
                                应用地址并重连
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 小节 2：离线演示与断线调试 */}
                      <div className="space-y-2 border-t border-line-subtle pt-4">
                        <h3 className="text-xs font-semibold text-muted">离线演示与断线调试</h3>
                        <div className="flex items-center justify-between gap-4 py-2">
                          <div>
                            <div className="text-[13px] font-medium text-ink">
                              前端 Mock 离线调试模式
                            </div>
                            <div className="mt-0.5 text-xs text-muted">
                              开启后无需启动后端或 Redis，切换时将自动刷新自选与行情缓存。
                            </div>
                          </div>
                          <Switch
                            checked={mockMode}
                            onCheckedChange={(checked) => {
                              switchMockMode(checked, queryClient);
                              toast.info(checked ? "已切换至 Mock 仿真模式" : "已切回真实后端模式");
                            }}
                          />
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
                                  onClick={() => handleMockDisconnect(modeKey)}
                                >
                                  {label}
                                </Button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>

                      {/* 小节 3：服务心跳与基础设施诊断 */}
                      <div className="space-y-3 border-t border-line-subtle pt-4">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-semibold text-muted">
                            服务心跳与基础设施诊断（只读）
                          </h3>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={handleRefreshHealth}
                          >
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
                              现货：{formatStreamState(health?.wsSpot)} · 永续：{formatStreamState(health?.wsFutures)} · 私有：{formatStreamState(health?.wsPrivate)}
                            </div>
                          </div>
                        </div>

                        <div className="num border-t border-line-subtle pt-2 text-xs text-muted">
                          Redis: {settingsQuery.data?.redisUrl ?? "--"} · Gateway:{" "}
                          {settingsQuery.data?.gatewayHost ?? "--"}:
                          {settingsQuery.data?.gatewayPort ?? "--"}
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              </>
            ) : null}

            {section === "strategy_risk" ? (
              <>
                {/* 常用区：去框化策略开关列表 */}
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-muted">策略运行开关</h3>
                    <span className="num text-[11px] text-muted">
                      当前 S1 参数包：{settingsQuery.data?.config?.active_s1_profile_id || "默认 S1 参数"}
                    </span>
                  </div>
                  <div className="divide-y divide-line-subtle">
                    {switchRow("enable_s1_donchian", StrategyName.S1_TREND_BREAKOUT)}
                    {switchRow("s1_enable_short", "允许顺势做空", {
                      indent: true,
                      disabled: !watchEnableS1,
                    })}
                    {switchRow("enable_s2a_squeeze_long", StrategyName.S2A_SQUEEZE_LONG)}
                    {switchRow("enable_s2b_exhaustion_short", StrategyName.S2B_EXHAUSTION_SHORT)}
                    {switchRow("include_watchlist_in_scan", "将自选币纳入扫描范围")}
                  </div>
                </section>

                {/* 常用区：3 x 2 核心风控红线 */}
                <section className="space-y-3 border-t border-line pt-5">
                  <h3 className="text-xs font-semibold text-muted">核心风控红线</h3>
                  <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
                    {numField("leverage", "默认逐仓杠杆", {
                      unit: "x",
                      min: 1,
                      max: 10,
                      step: 1,
                      integer: true,
                      stepper: true,
                      hint: "1–10x",
                    })}
                    {numField("risk_per_trade_pct", "单笔风险比例", {
                      unit: "%",
                      min: 0.2,
                      max: 10,
                      step: 0.1,
                      hint: "0.2–10%",
                    })}
                    {numField("max_concurrent_positions", "最大同时持仓", {
                      unit: "个",
                      min: 1,
                      max: 10,
                      step: 1,
                      integer: true,
                      stepper: true,
                      hint: "1–10",
                    })}
                    {numField("daily_max_loss_pct", "单日亏损熔断", {
                      unit: "%",
                      min: 1,
                      max: 30,
                      step: 0.5,
                      hint: "1–30%",
                    })}
                    {numField("max_drawdown_pct", "总回撤急停", {
                      unit: "%",
                      min: 5,
                      max: 60,
                      step: 0.5,
                      hint: "5–60%",
                    })}
                    {numField("fat_finger_confirm_usdt", "胖手指确认阈值", {
                      unit: "USDT",
                      min: 0,
                      step: 50,
                      hint: "≥ 0",
                    })}
                  </div>
                </section>

                {/* 折叠区：高级扫描与模拟参数 */}
                <section className="border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={() => setAdvancedStrategyOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
                      {advancedStrategyOpen ? (
                        <ChevronDown className="h-4 w-4 text-muted" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-muted" />
                      )}
                      高级扫描与模拟参数
                    </span>
                  </button>

                  {!advancedStrategyOpen ? (
                    <p className="num mt-1 pl-5 text-xs text-muted">
                      模拟本金 {Number(watchPaperInit) || 500} USDT · 轮询 {Number(watchPollSec) || 30}s ·
                      费率 {Number(watchFeeRatePct || 0).toFixed(2)}%
                    </p>
                  ) : (
                    <div className="mt-4 space-y-5">
                      <div className="space-y-2.5">
                        <h4 className="text-xs font-semibold text-muted">仓位与模拟成本</h4>
                        <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
                          {numField("paper_initial_usdt", "模拟盘初始本金", {
                            unit: "USDT",
                            min: 10,
                            step: 50,
                            hint: "≥ 10",
                          })}
                          {numField("max_notional_equity_ratio", "最大名义仓位/净值比", {
                            unit: "x",
                            min: 0.1,
                            max: 3,
                            step: 0.1,
                            hint: "0.1–3",
                          })}
                          {numField("max_single_order_usdt", "单笔名义上限", {
                            unit: "USDT",
                            min: 10,
                            step: 50,
                            hint: "≥ 10",
                          })}
                          {numField("fee_rate_pct", "模拟手续费率", {
                            unit: "%",
                            min: 0,
                            max: 2,
                            step: 0.01,
                            hint: "0–2%",
                          })}
                          {numField("slippage_rate_pct", "模拟滑点率", {
                            unit: "%",
                            min: 0,
                            max: 2,
                            step: 0.01,
                            hint: "0–2%",
                          })}
                        </div>
                      </div>

                      <div className="space-y-2.5 border-t border-line-subtle pt-4">
                        <h4 className="text-xs font-semibold text-muted">扫描池门槛</h4>
                        <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
                          {numField("s1_min_quote_volume_m", "顺势突破最小成交额", {
                            unit: "M USDT",
                            min: 0,
                            step: 5,
                            hint: "≥ 0",
                          })}
                          {numField("s2_min_quote_volume_m", "资金异动最小成交额", {
                            unit: "M USDT",
                            min: 0,
                            step: 5,
                            hint: "≥ 0",
                          })}
                          {numField("poll_interval_sec", "扫描轮询间隔", {
                            unit: "秒",
                            min: 10,
                            max: 300,
                            step: 5,
                            integer: true,
                            stepper: true,
                            hint: "10–300 秒",
                          })}
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted">
                            顺势突破候选币池（逗号分隔大写币种）
                          </label>
                          <Input
                            className="num uppercase"
                            placeholder="BTCUSDT,ETHUSDT,SOLUSDT"
                            {...form.register("s1_pool_text")}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              </>
            ) : null}

            {section === "notify" ? (
              <section className="space-y-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted">
                    Webhook 推送地址（钉钉 / 飞书 / Telegram / 企业微信）
                  </label>
                  <Input
                    passwordToggle
                    className="num"
                    placeholder="https://...（留空保持原值）"
                    {...form.register("notifyWebhookUrl")}
                  />
                </div>

                <div className="divide-y divide-line-subtle border-t border-line">
                  {switchRow("notify_on_fill", "成交通知", {
                    desc: "策略或手动成交时推送提醒",
                  })}
                  {switchRow("notify_on_stop_loss", "止损 / 熔断通知", {
                    desc: "触发止损或日亏熔断时立即推送",
                  })}
                  {switchRow("notify_on_disconnect", "断线告警", {
                    desc: "行情流或引擎心跳断开时通知",
                  })}
                  {switchRow("notify_on_error", "系统异常通知", {
                    desc: "下单拒绝或未捕获异常时通知",
                  })}
                  {switchRow("notify_sound", "浏览器提示音", {
                    desc: "严重告警时播放本地提示音",
                  })}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </form>

      {/* 未保存切换分区确认弹窗 */}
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
                if (pendingSection) {
                  setSection(pendingSection);
                }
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
