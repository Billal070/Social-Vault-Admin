'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type WorkspaceTheme = 'light' | 'dark';

interface WorkspaceUiState {
  theme: WorkspaceTheme;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  commandPaletteOpen: boolean;
  previewSkeletons: boolean;
  setTheme: (theme: WorkspaceTheme) => void;
  toggleTheme: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setMobileNavOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setPreviewSkeletons: (enabled: boolean) => void;
  togglePreviewSkeletons: () => void;
}

/**
 * Pure UI shell state managed with Zustand.
 * Never persists business records, auth tokens, or Credential Vault secrets.
 */
export const useWorkspaceStore = create<WorkspaceUiState>()(
  persist(
    (set) => ({
      theme: 'light',
      sidebarCollapsed: false,
      mobileNavOpen: false,
      commandPaletteOpen: false,
      previewSkeletons: false,
      setTheme: (theme) => set({ theme }),
      toggleTheme: () =>
        set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      toggleSidebarCollapsed: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
      setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
      setPreviewSkeletons: (previewSkeletons) => set({ previewSkeletons }),
      togglePreviewSkeletons: () =>
        set((state) => ({ previewSkeletons: !state.previewSkeletons })),
    }),
    {
      name: 'sv_admin_ui_prefs',
      partialize: (state) => ({
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
      }),
    }
  )
);
