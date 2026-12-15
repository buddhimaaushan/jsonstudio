import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Indent } from '../lib/json/format';

export type Theme = 'dark' | 'light' | 'system';

export interface Settings {
  theme: Theme;
  fontSize: number;
  lineWrap: boolean;
  indent: Indent;
  expandLevel: number;
  pageSize: number;
  autocomplete: boolean;
  naturalSort: boolean;
  confirmClose: boolean;
  showLineNumbers: boolean;
  highlightActiveLine: boolean;
}

export const defaultSettings: Settings = {
  theme: 'dark',
  fontSize: 14,
  lineWrap: true,
  indent: 2,
  expandLevel: 1,
  pageSize: 100,
  autocomplete: true,
  naturalSort: true,
  confirmClose: true,
  showLineNumbers: true,
  highlightActiveLine: true,
};

interface SettingsStore extends Settings {
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  reset: () => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      ...defaultSettings,
      set: (key, value) => set({ [key]: value } as Partial<Settings>),
      reset: () => set({ ...defaultSettings }),
    }),
    {
      name: 'json-studio:settings',
      partialize: (state) => {
        const { set: _set, reset: _reset, ...rest } = state;
        return rest;
      },
    },
  ),
);

/** Current settings without subscribing (for use outside React). */
export const getSettings = (): Settings => {
  const { set: _set, reset: _reset, ...rest } = useSettingsStore.getState();
  return rest;
};
