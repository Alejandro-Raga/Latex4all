import {
  BugIcon,
  DownloadIcon,
  FlaskConicalIcon,
  Loader2Icon,
} from "lucide-react";
import { useBugReport } from "@/components/bug-report-dialog";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/settings/settings-parts";
import { useSettingsStore, type UpdateChannel } from "@/stores/settings-store";
import { useUpdater } from "@/hooks/use-updater";

const CHANNELS: Array<{
  value: UpdateChannel;
  label: string;
  blurb: string;
  icon: typeof DownloadIcon;
}> = [
  {
    value: "release",
    label: "Release",
    blurb: "Tagged releases.",
    icon: DownloadIcon,
  },
  {
    value: "test",
    label: "Test",
    blurb: "Every build, as it lands.",
    icon: FlaskConicalIcon,
  },
];

/** Channel + auto-check controls, shown under Settings → Updates. */
export function UpdateSettings({ appVersion }: { appVersion?: string }) {
  const channel = useSettingsStore((s) => s.updateChannel);
  const setChannel = useSettingsStore((s) => s.setUpdateChannel);
  const autoCheck = useSettingsStore((s) => s.autoCheckForUpdates);
  const setAutoCheck = useSettingsStore((s) => s.setAutoCheckForUpdates);

  const { status, checkForUpdate, checkChannel } = useUpdater();

  return (
    <div className="space-y-5 p-5">
      <div className="space-y-2.5">
        <span className="font-medium text-sm">Update channel</span>
        <div className="grid gap-2 sm:grid-cols-2">
          {CHANNELS.map(({ value, label, blurb, icon: Icon }) => (
            <button
              key={value}
              onClick={() => {
                setChannel(value);
                // Picking a channel asks it what it has. On release that
                // surfaces the rollback when the machine is ahead of it, which
                // is the only thing the button here used to do.
                void checkChannel(value);
              }}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                channel === value
                  ? "border-primary/60 bg-primary/5"
                  : "border-border/60 bg-card/30 hover:bg-muted/40"
              }`}
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="font-medium text-sm">{label}</div>
                <div className="mt-0.5 text-muted-foreground text-xs leading-snug">
                  {blurb}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">Check for updates on launch</span>
        <Toggle
          checked={autoCheck}
          onChange={setAutoCheck}
          label="Check for updates on launch"
        />
      </div>

      <div className="flex items-center gap-3 border-border/60 border-t pt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={() => checkForUpdate()}
          disabled={!channel || status.state === "checking"}
          className="gap-1.5"
        >
          {status.state === "checking" && (
            <Loader2Icon className="size-3.5 animate-spin" />
          )}
          Check now
        </Button>
        <span className="text-muted-foreground text-xs">
          {appVersion ? `Current version ${appVersion}` : null}
          {status.state === "up-to-date" && ": up to date"}
          {status.state === "available" && `: ${status.version} available`}
          {status.state === "error" && ": check failed"}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto gap-1.5"
          onClick={() => useBugReport.getState().show()}
        >
          <BugIcon className="size-3.5" />
          Report a bug
        </Button>
      </div>
    </div>
  );
}
