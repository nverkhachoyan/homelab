import { sql } from "drizzle-orm";
import { z } from "zod";
import type { HubDb } from "./db/client.js";
import { pluginSettings } from "./db/schema.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Store } from "./store.js";
import type { PluginSettings } from "./types.js";

const log = createLogger("plugin-settings");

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
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly store?: Store<Record<string, Partial<PluginSettings>>>,
    private readonly onChange?: () => void,
    private readonly db?: HubDb,
  ) {
    this.settings = {};
    if (!this.db) {
      const saved = this.store?.read();
      const parsed = saved ? storedMapSchema.safeParse(saved) : null;
      if (parsed?.success) {
        for (const [id, entry] of Object.entries(parsed.data)) {
          this.settings[id] = { ...DEFAULT_PLUGIN_SETTINGS, ...entry };
        }
      }
    }
  }

  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db.select().from(pluginSettings);
    this.settings = {};
    for (const row of rows) {
      this.settings[row.pluginId] = {
        showOnOverview: row.showOnOverview,
        showCards: row.showCards,
        muteAlerts: row.muteAlerts,
        muteVoice: row.muteVoice,
        muteActivity: row.muteActivity,
      };
    }
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  get(pluginId: string): PluginSettings {
    return this.settings[pluginId] ?? { ...DEFAULT_PLUGIN_SETTINGS };
  }

  update(pluginId: string, patch: Partial<PluginSettings>): PluginSettings {
    const next: PluginSettings = { ...this.get(pluginId), ...patch };
    this.settings = { ...this.settings, [pluginId]: next };
    if (this.db) {
      const db = this.db;
      this.writeChain = this.writeChain
        .then(async () => {
          await db
            .insert(pluginSettings)
            .values({
              pluginId,
              showOnOverview: next.showOnOverview,
              showCards: next.showCards,
              muteAlerts: next.muteAlerts,
              muteVoice: next.muteVoice,
              muteActivity: next.muteActivity,
            })
            .onConflictDoUpdate({
              target: pluginSettings.pluginId,
              set: {
                showOnOverview: sql`excluded.show_on_overview`,
                showCards: sql`excluded.show_cards`,
                muteAlerts: sql`excluded.mute_alerts`,
                muteVoice: sql`excluded.mute_voice`,
                muteActivity: sql`excluded.mute_activity`,
                updatedAt: sql`now()`,
              },
            });
        })
        .catch((err) => {
          log.warn(`failed saving plugin settings for "${pluginId}": ${errorMessage(err)}`);
        });
    } else {
      this.store?.write(this.settings);
    }
    this.onChange?.();
    return { ...next };
  }
}
