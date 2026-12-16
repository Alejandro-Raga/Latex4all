import {
  BugIcon,
  DownloadIcon,
  FlaskConicalIcon,
  Loader2Icon,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { useBugReport } from "@/components/bug-report-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUpdaterStore } from "@/stores/updater-store";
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

      <EarlierVersions appVersion={appVersion} />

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

interface Release {
  tag: string;
  version: string;
  date: string | null;
}

/**
 * Going back: a release installed again over a version that broke
 * something. Projects, notes and settings stay as they are.
 */
function EarlierVersions({ appVersion }: { appVersion?: string }) {
  const channel = useSettingsStore((s) => s.updateChannel) ?? "release";
  const busy = useUpdaterStore(
    (s) =>
      s.status.state === "downloading" ||
      s.status.state === "installing" ||
      s.status.state === "ready",
  );
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string>("");
  const [sure, setSure] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<Release[]>("updater_releases");
      const others = list.filter((r) => r.version !== appVersion);
      setReleases(others);
      setPicked(others[0]?.tag ?? "");
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const chosen = releases?.find((r) => r.tag === picked);
  return (
    <div className="space-y-2.5 border-border/60 border-t pt-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm">Go back to an earlier version</div>
          <div className="text-muted-foreground text-xs leading-snug">
            If an update broke something. Your projects, notes and settings stay
            as they are.
          </div>
        </div>
        {!releases && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="shrink-0 gap-1.5"
          >
            {loading && <Loader2Icon className="size-3.5 animate-spin" />}
            Show versions
          </Button>
        )}
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}
      {releases && releases.length === 0 && (
        <p className="text-muted-foreground text-xs">No other versions.</p>
      )}
      {releases && releases.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={picked}
            onValueChange={(v) => {
              setPicked(v);
              setSure(false);
            }}
          >
            <SelectTrigger size="sm" className="w-48" aria-label="Version">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {releases.map((r) => (
                <SelectItem key={r.tag} value={r.tag}>
                  {r.version}
                  {r.date
                    ? ` · ${new Date(r.date).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}`
                    : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant={sure ? "destructive" : "outline"}
            size="sm"
            disabled={!chosen || busy}
            onClick={() => {
              if (!chosen) return;
              if (!sure) return setSure(true);
              setSure(false);
              void useUpdaterStore.getState().install(channel, chosen.tag);
            }}
          >
            {sure ? `Install ${chosen?.version} now` : "Install"}
          </Button>
        </div>
      )}
      {sure && (
        <p className="text-muted-foreground text-xs">
          Click again to install it. Newer versions will still be offered:
          choose Not now to stay on this one, or turn off Check for updates on
          launch.
        </p>
      )}
    </div>
  );
}
