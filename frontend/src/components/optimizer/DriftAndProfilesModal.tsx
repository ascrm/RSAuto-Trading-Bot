import { Activity, Lock, ShieldCheck, SlidersHorizontal } from "lucide-react";
import {
  ActiveParamsAndSpecsSection,
  DRIFT_LEVEL_META,
  DriftMonitorSection,
  LockedRiskInvariantsSection,
  StrategyProfilesSection,
} from "@/components/optimizer/DriftStatusPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HelpTip } from "@/components/ui/tooltip";
import {
  useOptimizerStore,
  type SystemStatusModalTab,
} from "@/stores/useOptimizerStore";
import type {
  DriftStatus,
  OptimizerMetaResponse,
  StrategyProfile,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatFullTime } from "@/utils/format";

export function DriftAndProfilesModal({
  drift,
  profiles,
  meta,
  lockedRiskInvariants = {},
  resettingDrift,
  activatingId,
  onResetDrift,
  onActivateProfile,
  onBacktestProfile,
}: {
  drift: DriftStatus | undefined;
  profiles: StrategyProfile[];
  meta?: OptimizerMetaResponse;
  lockedRiskInvariants?: Record<string, string | number>;
  resettingDrift: boolean;
  activatingId: string | null;
  onResetDrift: () => Promise<boolean> | void;
  onActivateProfile: (profileId: string) => Promise<boolean> | void;
  onBacktestProfile?: (profile: StrategyProfile) => void;
}) {
  const open = useOptimizerStore((s) => s.driftModalOpen);
  const setOpen = useOptimizerStore((s) => s.setDriftModalOpen);
  const activeTab = useOptimizerStore((s) => s.driftModalTab);
  const setActiveTab = useOptimizerStore((s) => s.setDriftModalTab);

  const level = String(drift?.level ?? "NORMAL");
  const driftMeta = DRIFT_LEVEL_META[level] ?? {
    label: level,
    variant: "up" as const,
  };
  const isAbnormal = level !== "NORMAL";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[86vh] w-[min(94vw,880px)] flex-col overflow-hidden p-0">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as SystemStatusModalTab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="shrink-0 border-b border-line bg-elevated/40">
            <DialogHeader className="mb-0 px-5 pb-3 pt-4 pr-11">
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
                    level === "PAUSED"
                      ? "border-down/40 bg-down/15 text-down"
                      : isAbnormal
                        ? "border-warn/40 bg-warn/15 text-warn"
                        : "border-up/40 bg-up/15 text-up"
                  )}
                >
                  <ShieldCheck className="h-[18px] w-[18px]" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-[15px]">系统状态与风控中心</DialogTitle>
                  <HelpTip content="统一查看实盘退化监控、已签发 SHA256 参数包与引擎只读硬风控红线。" />
                  <Badge variant={driftMeta.variant} className="text-[10.5px]">
                    {driftMeta.label}
                  </Badge>
                  <span className="num text-[11px] text-muted">
                    倍率 {(drift?.riskScale ?? 1).toFixed(1)}x
                  </span>
                </div>
                <DialogDescription className="sr-only">
                  查看实盘退化监控、已签发参数包、S1 全量参数与硬风控红线
                </DialogDescription>
              </div>
            </DialogHeader>

            <TabsList className="w-full justify-start border-b-0 px-5">
              <TabsTrigger value="drift" className="gap-1.5 px-3 py-2 text-xs">
                <Activity className="h-3.5 w-3.5" />
                <span>实盘退化监控</span>
                {isAbnormal ? (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      level === "PAUSED" ? "bg-down" : "bg-warn"
                    )}
                  />
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="profiles" className="gap-1.5 px-3 py-2 text-xs">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>已签发参数包</span>
                <span className="num rounded bg-elevated px-1.5 py-0 text-[10px] text-muted">
                  {profiles.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="params" className="gap-1.5 px-3 py-2 text-xs">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>策略参数与规格</span>
              </TabsTrigger>
              <TabsTrigger value="risk" className="gap-1.5 px-3 py-2 text-xs">
                <Lock className="h-3.5 w-3.5" />
                <span>硬风控红线</span>
              </TabsTrigger>
            </TabsList>
          </div>

          <DialogBody>
            <TabsContent value="drift">
              <DriftMonitorSection
                drift={drift}
                resettingDrift={resettingDrift}
                onResetDrift={onResetDrift}
                embedded
              />
            </TabsContent>
            <TabsContent value="profiles">
              <StrategyProfilesSection
                profiles={profiles}
                activatingId={activatingId}
                onActivateProfile={onActivateProfile}
                onBacktestProfile={onBacktestProfile}
                runtimeRiskConfig={meta?.runtimeRiskConfig}
                embedded
              />
            </TabsContent>
            <TabsContent value="params">
              <ActiveParamsAndSpecsSection meta={meta} />
            </TabsContent>
            <TabsContent value="risk">
              <LockedRiskInvariantsSection
                invariants={meta?.lockedRiskInvariants ?? lockedRiskInvariants}
              />
            </TabsContent>
          </DialogBody>
        </Tabs>

        <DialogFooter className="justify-between">
          <span className="num text-[11px] text-muted">
            {drift?.updatedAtTs ? `最近更新：${formatFullTime(drift.updatedAtTs)}` : ""}
          </span>
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
