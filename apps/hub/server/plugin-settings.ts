import { z } from "zod";
import type { Store } from "./store.js";
import type { PluginSettings } from "./types.js";

export const DEFAULT_PLUGIN_SETTINGS: PluginSettings = {
  showOnOverview: true,
  showCards: true,
  muteAlerts: false,
  muteVoice: false,
  muteActivity: false,
};

export const pluginSettingsPatchSchema = z
  .strictObject({
    showOnOverview: z.boolean(),
    showCards: z.boolean(),
    muteAlerts: z.boolean(),
    muteVoice: z.boolean(),
    muteActivity: z.boolean(),
  })
  .partial();

const storedMapSchema = z.record(z.string().min(1), pluginSettingsPatchSchema);

export class PluginSettingsManager {
  private settings: Record<string, PluginSettings>;

  constructor(
    private readonly store?: Store<Record<string, Partial<PluginSettings>>>,
    private readonly onChange?: () => void,
  ) {
    const saved = this.store?.read();
    const parsed = saved ? storedMapSchema.safeParse(saved) : null;
    this.settings = {};
    if (parsed?.success) {
      for (const [id, entry] of Object.entries(parsed.data)) {
        this.settings[id] = { ...DEFAULT_PLUGIN_SETTINGS, ...entry };
      }
    }
  }

  get(pluginId: string): PluginSettings {
    return this.settings[pluginId] ?? { ...DEFAULT_PLUGIN_SETTINGS };
  }

  update(pluginId: string, patch: Partial<PluginSettings>): PluginSettings {
    const next: PluginSettings = { ...this.get(pluginId), ...patch };
    this.settings = { ...this.settings, [pluginId]: next };
    this.store?.write(this.settings);
    this.onChange?.();
    return { ...next };
  }
}
