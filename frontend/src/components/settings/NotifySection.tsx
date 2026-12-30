import { Controller, type UseFormReturn } from "react-hook-form";
import type { SettingsFormValues } from "@/components/settings/settingsSchema";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "@/components/ui/tooltip";

export function NotifySection({
  form,
}: {
  form: UseFormReturn<SettingsFormValues>;
}) {
  const rows: Array<{
    name:
      | "notify_on_fill"
      | "notify_on_stop_loss"
      | "notify_on_disconnect"
      | "notify_on_error"
      | "notify_sound";
    label: string;
    desc: string;
  }> = [
    { name: "notify_on_fill", label: "成交通知", desc: "策略或手动成交时推送提醒。" },
    { name: "notify_on_stop_loss", label: "止损 / 熔断通知", desc: "触发止损或日亏熔断时立即推送。" },
    { name: "notify_on_disconnect", label: "断线告警", desc: "行情流或引擎心跳断开时通知。" },
    { name: "notify_on_error", label: "系统异常通知", desc: "下单拒绝或未捕获异常时通知。" },
    { name: "notify_sound", label: "浏览器提示音", desc: "严重告警时播放本地提示音。" },
  ];

  return (
    <section className="space-y-5">
      <div className="space-y-1.5">
        <div className="flex items-center gap-1">
          <label className="text-xs font-medium text-muted">Webhook 推送地址</label>
          <HelpTip content="支持钉钉 / 飞书 / Telegram / 企业微信，留空保持原值。" />
        </div>
        <Input
          passwordToggle
          className="num"
          placeholder="https://...（留空保持原值）"
          {...form.register("notifyWebhookUrl")}
        />
      </div>

      <div className="divide-y divide-line-subtle border-t border-line">
        {rows.map((row) => (
          <div key={row.name} className="flex items-center justify-between gap-4 py-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-[13px] font-medium text-ink">{row.label}</span>
              <HelpTip content={row.desc} />
            </div>
            <Controller
              control={form.control}
              name={row.name}
              render={({ field }) => (
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              )}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
