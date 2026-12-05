import { create } from "zustand";
import { loadPaneLayout } from "@/lib/pane-layout";

interface PreviewState {
  visible: boolean;
  toggle: () => void;
  setVisible: (v: boolean) => void;
}

export const usePreviewStore = create<PreviewState>((set) => ({
  visible: loadPaneLayout().pdf,
  toggle: () => set((s) => ({ visible: !s.visible })),
  setVisible: (v) => set({ visible: v }),
}));
