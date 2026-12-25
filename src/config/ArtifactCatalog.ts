// Artifacts (`artifacts.json`, exported from the Unity ArtifactDefinition asset): the second gear layer on top of the
// runes. Every monster wears one artifact per slot: the Element artifact only fits monsters of its element and the Role
// artifact only fits monsters of its role. An artifact has a flat main stat that grows with its level and up to
// `maxLines` effect lines. See docs/ARTIFACTS.md. camelCase and PascalCase keys (JsonUtility output) are accepted.

import fs from "node:fs";
import * as fsp from "node:fs/promises";
import { z } from "zod";
import { ARTIFACT_EFFECTS, ARTIFACT_MAIN_STATS, ARTIFACT_SLOTS } from "./artifact-constants.js";
import { locateCatalogFile } from "./catalog-file-locator.js";
import { camelizeKeys } from "./ShopCatalog.js";

export * from "./artifact-constants.js";

const int = (fallback: number, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const MainStatSchema = z.object({
  stat: z.enum(ARTIFACT_MAIN_STATS),
  /** Value at level 0. */
  base: int(0, 0),
  /** Added per level. */
  perLevel: int(0, 0),
  /** Added once at the maximum level. */
  maxLevelBonus: int(0, 0),
});

const EffectSchema = z.object({
  effect: z.enum(ARTIFACT_EFFECTS),
  /** Slots whose artifacts can roll the effect. */
  slots: z.array(z.enum(ARTIFACT_SLOTS)).min(1).default([...ARTIFACT_SLOTS]),
  /** Percent added by each roll (a line starts with one roll and grows with every improvement). */
  min: int(1, 1, 100),
  max: int(1, 1, 100),
});

const QualitySchema = z.object({
  /** Effect lines of a new artifact of this quality. */
  initialLines: int(0, 0, 6),
  /** Relative weight when the quality is rolled. */
  weight: z.coerce.number().min(0).default(0),
});

export const DEFAULT_ARTIFACT_QUALITIES = [
  { initialLines: 0, weight: 40 },
  { initialLines: 1, weight: 30 },
  { initialLines: 2, weight: 18 },
  { initialLines: 3, weight: 9 },
  { initialLines: 4, weight: 3 },
];

export const DEFAULT_ARTIFACT_MAIN_STATS: Array<z.input<typeof MainStatSchema>> = [
  { stat: "HPFlat", base: 160, perLevel: 80, maxLevelBonus: 140 },
  { stat: "ATKFlat", base: 10, perLevel: 5, maxLevelBonus: 15 },
  { stat: "DEFFlat", base: 10, perLevel: 5, maxLevelBonus: 15 },
];

export const DEFAULT_ARTIFACT_EFFECTS: Array<z.input<typeof EffectSchema>> = [
  { effect: "DamageDealt", slots: ["Element", "Role"], min: 1, max: 3 },
  { effect: "DamageReduction", slots: ["Element", "Role"], min: 1, max: 3 },
  { effect: "AdvantageDamage", slots: ["Element"], min: 3, max: 5 },
  { effect: "CritDamage", slots: ["Element"], min: 3, max: 5 },
  { effect: "Lifesteal", slots: ["Element"], min: 1, max: 2 },
  { effect: "BossDamage", slots: ["Role"], min: 3, max: 5 },
  { effect: "HealingDone", slots: ["Role"], min: 3, max: 5 },
  { effect: "Counterattack", slots: ["Role"], min: 2, max: 3 },
];

const DEFAULT_UPGRADE_COSTS = [1000, 1500, 2000, 3000, 4000, 5000, 6500, 8000, 10000, 12500, 15000, 18000, 21500, 25000, 30000];

export const ArtifactConfigSchema = z.object({
  /** Off: no artifact can be equipped or upgraded and battles ignore them. */
  enabled: z.boolean().default(true),
  /** Artifacts an account can hold. */
  capacity: int(200, 1, 500),
  maxLevel: int(15, 1, 30),
  upgradeCurrencyId: z.string().min(1).default("GO"),
  /** Cost of leaving each level (index 0 = level 0 to 1); the last entry repeats. Upgrades never fail. */
  upgradeCosts: z.array(z.coerce.number().int().min(0)).min(1).default(DEFAULT_UPGRADE_COSTS),
  /** Levels that add a line (below `maxLines`) or improve a random one. */
  breakpoints: z.array(z.coerce.number().int().min(1)).default([3, 6, 9, 12]),
  maxLines: int(4, 1, 6),
  /** Quality 1 (Normal) to 5 (Legendary), the same scale as the runes. */
  qualities: z.array(QualitySchema).length(5).default(DEFAULT_ARTIFACT_QUALITIES),
  mainStats: z.array(MainStatSchema).min(1).default(DEFAULT_ARTIFACT_MAIN_STATS as Array<z.infer<typeof MainStatSchema>>),
  effects: z.array(EffectSchema).default(DEFAULT_ARTIFACT_EFFECTS as Array<z.infer<typeof EffectSchema>>),
  /** Element ids an Element artifact can roll. */
  elements: z.array(z.string().min(1).max(64)).min(1)
    .default(["fire_element", "water_element", "ground_element", "light_element", "dark_element"]),
  /** Sale price: `perQuality * quality + perLevel * level`. */
  sell: z.object({
    currencyId: z.string().min(1).default("GO"),
    perQuality: int(1000, 0),
    perLevel: int(500, 0),
  }).prefault({}),
});

export type ArtifactConfig = z.infer<typeof ArtifactConfigSchema>;
export type ArtifactMainStatRule = ArtifactConfig["mainStats"][number];
export type ArtifactEffectRule = ArtifactConfig["effects"][number];

/** Rules zod cannot express: unique main stats and effects, `min <= max`. Throws on the first problem. */
export function validateArtifactConfig(config: ArtifactConfig): void {
  const stats = new Set<string>();
  for (const rule of config.mainStats) {
    if (stats.has(rule.stat)) throw new Error(`Duplicate artifact main stat: ${rule.stat}`);
    stats.add(rule.stat);
  }
  const effects = new Set<string>();
  for (const rule of config.effects) {
    if (effects.has(rule.effect)) throw new Error(`Duplicate artifact effect: ${rule.effect}`);
    if (rule.min > rule.max) throw new Error(`Artifact effect ${rule.effect}: min is greater than max`);
    effects.add(rule.effect);
  }
}

let catalog: ArtifactConfig = ArtifactConfigSchema.parse({});

/** Parses and validates `artifacts.json` (throws on invalid data). */
export function parseArtifactConfig(rawText: string): ArtifactConfig {
  const config = ArtifactConfigSchema.parse(camelizeKeys(JSON.parse(rawText)));
  validateArtifactConfig(config);
  return config;
}

export function getArtifactConfig(): ArtifactConfig {
  return catalog;
}

/** Replaces the in-memory config (tests / programmatic setups). */
export function setArtifactConfig(next: ArtifactConfig): void {
  catalog = next;
}

export function loadArtifactConfigOnce(): ArtifactConfig {
  const file = locateCatalogFile("artifacts.json");
  if (!file) {
    console.warn("[ArtifactConfig] artifacts.json not found; using the defaults.");
    return catalog;
  }
  catalog = parseArtifactConfig(fs.readFileSync(file, "utf8"));
  console.log(`[ArtifactConfig] loaded ${catalog.effects.length} effects from: ${file}`);
  return catalog;
}

export async function reloadArtifactConfigFromFile(filePath: string): Promise<ArtifactConfig> {
  catalog = parseArtifactConfig(await fsp.readFile(filePath, "utf8"));
  console.log(`[ArtifactConfig] reloaded ${catalog.effects.length} effects from: ${filePath}`);
  return catalog;
}
