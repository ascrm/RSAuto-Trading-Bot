import { ActiveParamsAndSpecsSection } from "@/components/optimizer/status/ActiveParamsAndSpecsSection";
import { DriftMonitorSection } from "@/components/optimizer/status/DriftMonitorSection";
import { HoldoutVaultSection } from "@/components/optimizer/status/HoldoutVaultSection";
import { LockedRiskInvariantsSection } from "@/components/optimizer/status/LockedRiskInvariantsSection";
import { StrategyProfilesSection } from "@/components/optimizer/status/StrategyProfilesSection";
import {
  DRIFT_LEVEL_META,
  RISK_LABEL_MAP,
  formatRiskValue,
} from "@/components/optimizer/status/shared";
import type {
  DriftStatus,
  OptimizerSessionDetail,
  StrategyProfile,
} from "@/types/optimizer";

export {
  ActiveParamsAndSpecsSection,
  DRIFT_LEVEL_META,
  DriftMonitorSection,
  HoldoutVaultSection,
  LockedRiskInvariantsSection,
  RISK_LABEL_MAP,
  StrategyProfilesSection,
  formatRiskValue,
};

export function DriftAndHoldoutPanel({
  detail,
  profiles,
  drift,
  unsealing,
  activatingId,
  resettingDrift,
  onUnseal,
  onActivateProfile,
  onResetDrift,
}: {
  detail: OptimizerSessionDetail | null;
  profiles: StrategyProfile[];
  drift: DriftStatus | undefined;
  unsealing: boolean;
  activatingId: string | null;
  resettingDrift: boolean;
  onUnseal: () => Promise<boolean> | void;
  onActivateProfile: (profileId: string) => Promise<boolean> | void;
  onResetDrift: () => Promise<boolean> | void;
}) {
  return (
    <div className="space-y-4">
      <HoldoutVaultSection
        detail={detail}
        unsealing={unsealing}
        onUnseal={onUnseal}
      />
      <DriftMonitorSection
        drift={drift}
        resettingDrift={resettingDrift}
        onResetDrift={onResetDrift}
      />
      <StrategyProfilesSection
        profiles={profiles}
        activatingId={activatingId}
        onActivateProfile={onActivateProfile}
      />
    </div>
  );
}
