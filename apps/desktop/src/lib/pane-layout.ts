/**
 * Which of the workspace's panes were shown (code, PDF, sidebar folded or
 * not), the same for every project, so the window comes back as it was left.
 * Their widths are kept by the panel groups themselves (autoSaveId).
 */
export interface PaneLayout {
  code: boolean;
  pdf: boolean;
  sidebarFolded: boolean;
}

const KEY = "latex4all-panes";
const DEFAULT: PaneLayout = { code: true, pdf: true, sidebarFolded: false };

export function loadPaneLayout(): PaneLayout {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const p = JSON.parse(raw) as Partial<PaneLayout>;
    const code = p.code !== false;
    const pdf = p.pdf !== false;
    return {
      // One of the two is always shown.
      code: code || !pdf,
      pdf,
      sidebarFolded: p.sidebarFolded === true,
    };
  } catch {
    return DEFAULT;
  }
}

export function savePaneLayout(layout: PaneLayout) {
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // Not kept: the default layout next time.
  }
}
