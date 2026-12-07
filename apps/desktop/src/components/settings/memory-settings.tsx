import { Segmented as Choice } from "@/components/ui/segmented";
import { IS_IPAD } from "@/lib/platform";
import {
  DEFAULT_MEMORY,
  type MemorySettings as Memory,
  useSettingsStore,
} from "@/stores/settings-store";
import { SettingRow, Toggle } from "./settings-parts";

const FRESH: Memory = {
  start: "home",
  library: "home",
  vaultLibrary: "home",
  vaultProject: "project",
};

/** Settings → General. */
export function MemorySettings() {
  const memory = { ...DEFAULT_MEMORY, ...useSettingsStore((s) => s.memory) };
  const setMemory = useSettingsStore((s) => s.setMemory);
  const fresh =
    memory.start === "home" &&
    memory.library === "home" &&
    memory.vaultLibrary === "home";
  return (
    <div className="divide-y divide-border/60">
      <SettingRow
        label="Start fresh every time"
        detail="After a restart, open everything on its start page."
      >
        <Toggle
          label="Start fresh every time"
          checked={fresh}
          onChange={(on) => setMemory(on ? FRESH : DEFAULT_MEMORY)}
        />
      </SettingRow>
      <SettingRow label="On launch">
        <Choice
          label="On launch"
          value={memory.start}
          options={[
            { value: "last", label: "Where I left off" },
            { value: "home", label: "Home" },
          ]}
          onChange={(start) => setMemory({ start })}
        />
      </SettingRow>
      <SettingRow label="Library" detail="After a restart.">
        <Choice
          label="Library after a restart"
          value={memory.library}
          options={[
            { value: "last", label: "Last paper" },
            { value: "home", label: "Start page" },
          ]}
          onChange={(library) => setMemory({ library })}
        />
      </SettingRow>
      <SettingRow label="Vault in the Library" detail="After a restart.">
        <Choice
          label="Vault in the Library after a restart"
          value={memory.vaultLibrary}
          options={[
            { value: "home", label: "Main page" },
            { value: "last", label: "Last note" },
          ]}
          onChange={(vaultLibrary) => setMemory({ vaultLibrary })}
        />
      </SettingRow>
      {/* The iPad doesn't open projects to write in. */}
      {!IS_IPAD && (
        <SettingRow label="Vault in a project" detail="When opening a project.">
          <Choice
            label="Vault in a project"
            value={memory.vaultProject}
            options={[
              { value: "project", label: "Project's note" },
              { value: "last", label: "Last note" },
              { value: "home", label: "Main page" },
            ]}
            onChange={(vaultProject) => setMemory({ vaultProject })}
          />
        </SettingRow>
      )}
    </div>
  );
}
