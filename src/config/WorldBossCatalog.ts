// World Boss (`world_boss.json`, exported from the Unity WorldBossConfig asset): one shared boss per event, attacked by
// every player a few times a day. See docs/WORLD_BOSS.md. camelCase and PascalCase keys (JsonUtility output) are accepted.

import fs from "node:fs";
import * as fsp from "node:fs/promises";
import { z } from "zod";
import { locateCatalogFile } from "./catalog-file-locator.js";
import { camelizeKeys, ShopPackPayloadSchema } from "./ShopCatalog.js";

const int = (fallback: number, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(fallback);
const factor = (fallback: number, min: number, max: number) => z.coerce.number().min(min).max(max).default(fallback);

/** `yyyy-MM-ddTHH:mm:ssZ` (UTC, no milliseconds): the Unity offline backend parses the same exact format. */
const ANCHOR_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const isExactUtcInstant = (value: string) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace(".000Z", "Z") === value;
};

const ID = z.string().min(1).max(48).regex(/^[A-Za-z0-9_-]+$/);

export const WorldBossSchema = z.object({
  id: ID,
  /** English display name: mail parameter and client fallback of `text_world_boss_<id>`. */
  name: z.string().min(1).max(64),
  /** Monster of the character catalog: model, element, skills and passives of the boss. */
  characterId: z.string().min(1).max(64),
  star: int(6, 1, 6),
  level: int(40, 1, 100),
  awakeningIndex: int(0, 0, 10),
  skillLevels: z.array(z.coerce.number().int().min(1)).max(8).default([]),
  /** Shared HP of the event. */
  maxHp: int(50_000_000, 1, 1_000_000_000_000),
  /**
   * HP used by everything that scales with the boss' max HP (damage over time, bombs, "target max HP" terms, its own
   * HP-based skills), as a multiple of the monster's own HP. The shared HP would make those effects absurd.
   */
  hpScalingFactor: factor(1, 0.01, 1000),
  attackFactor: factor(1, 0.01, 1000),
  defenseFactor: factor(1, 0, 1000),
  speedBonus: int(0, -200, 500),
});

/** Reward of one attack: the highest tier whose `minDamage` was reached. */
export const WorldBossDamageTierSchema = z.object({
  id: ID,
  /** Grade shown to the player ("S", "A"...). */
  name: z.string().min(1).max(16),
  minDamage: int(0, 0),
  rewards: ShopPackPayloadSchema.prefault({}),
});

/** Event reward by final rank: the first tier the player reaches with `maxRank` or `maxPercent` (0 = not used). */
export const WorldBossRankTierSchema = z.object({
  id: ID,
  maxRank: int(0, 0),
  /** Best X% of the participants. */
  maxPercent: int(0, 0, 100),
  rewards: ShopPackPayloadSchema.prefault({}),
});

const pack = (currencies: Array<[string, number]>, artifacts: Array<{ quality?: number; quantity: number }> = []) => ({
  currencies: currencies.map(([currencyId, amount]) => ({ currencyId, amount })),
  artifacts,
});

export const DEFAULT_WORLD_BOSSES = [
  { id: "inferno_dragon", name: "Inferno Dragon", characterId: "dragon_fire" },
  { id: "abyssal_dragon", name: "Abyssal Dragon", characterId: "dragon_water" },
  { id: "earthen_dragon", name: "Earthen Dragon", characterId: "dragon_ground" },
  { id: "radiant_dragon", name: "Radiant Dragon", characterId: "dragon_light" },
  { id: "umbral_dragon", name: "Umbral Dragon", characterId: "dragon_dark" },
];

export const DEFAULT_DAMAGE_TIERS = [
  { id: "f", name: "F", minDamage: 0, rewards: pack([["GO", 3000]]) },
  { id: "e", name: "E", minDamage: 5_000, rewards: pack([["GO", 6000]]) },
  { id: "d", name: "D", minDamage: 15_000, rewards: pack([["GO", 10_000]], [{ quantity: 1 }]) },
  { id: "c", name: "C", minDamage: 30_000, rewards: pack([["GO", 15_000], ["DM", 5]], [{ quantity: 1 }]) },
  { id: "b", name: "B", minDamage: 60_000, rewards: pack([["GO", 22_000], ["DM", 10]], [{ quantity: 1 }]) },
  { id: "a", name: "A", minDamage: 120_000, rewards: pack([["GO", 30_000], ["DM", 15]], [{ quantity: 2 }]) },
  { id: "s", name: "S", minDamage: 250_000, rewards: pack([["GO", 45_000], ["DM", 25]], [{ quality: 3, quantity: 1 }, { quantity: 1 }]) },
  { id: "ss", name: "SS", minDamage: 500_000, rewards: pack([["GO", 60_000], ["DM", 40]], [{ quality: 4, quantity: 1 }, { quantity: 1 }]) },
];

export const DEFAULT_RANK_TIERS = [
  { id: "rank_1", maxRank: 1, rewards: pack([["DM", 500], ["GO", 500_000]], [{ quality: 5, quantity: 2 }]) },
  { id: "rank_3", maxRank: 3, rewards: pack([["DM", 350], ["GO", 350_000]], [{ quality: 5, quantity: 1 }]) },
  { id: "rank_10", maxRank: 10, rewards: pack([["DM", 250], ["GO", 250_000]], [{ quality: 4, quantity: 2 }]) },
  { id: "top_10", maxPercent: 10, rewards: pack([["DM", 150], ["GO", 150_000]], [{ quality: 4, quantity: 1 }]) },
  { id: "top_50", maxPercent: 50, rewards: pack([["DM", 80], ["GO", 80_000]], [{ quality: 3, quantity: 1 }]) },
  { id: "all", maxPercent: 100, rewards: pack([["DM", 40], ["GO", 40_000]], [{ quantity: 1 }]) },
];

export const WorldBossConfigSchema = z.object({
  enabled: z.boolean().default(true),
  /** Event 1 starts here (UTC); a new event starts every `cycleDays`. */
  anchor: z.string().regex(ANCHOR_PATTERN, "anchor must be yyyy-MM-ddTHH:mm:ssZ").refine(isExactUtcInstant, "anchor is not a valid UTC date")
    .default("2026-01-05T00:00:00Z"),
  cycleDays: int(7, 1, 365),
  /** Days of the cycle in which the boss can be attacked; the rest is a break before the next one. */
  activeDays: int(7, 1, 365),
  /** Minutes after the end in which a battle that was already running still counts; the rewards are sent after them. */
  settleDelayMinutes: int(15, 0, 1440),
  attemptsPerDay: int(3, 1, 100),
  resetHourUtc: int(0, 0, 23),
  /** Turns of one attack (turns of every unit count). */
  turnLimit: int(80, 1, 500),
  frontSlots: int(4, 0, 6),
  backSlots: int(0, 0, 6),
  /** Players in the ranking list. */
  rankingSize: int(50, 1, 200),
  /** The events rotate through the list. */
  bosses: z.array(WorldBossSchema).min(1).max(50).default(DEFAULT_WORLD_BOSSES.map((boss) => WorldBossSchema.parse(boss))),
  damageTiers: z.array(WorldBossDamageTierSchema).min(1).max(30).default(DEFAULT_DAMAGE_TIERS.map((tier) => WorldBossDamageTierSchema.parse(tier))),
  rankTiers: z.array(WorldBossRankTierSchema).max(30).default(DEFAULT_RANK_TIERS.map((tier) => WorldBossRankTierSchema.parse(tier))),
  /** Added to the event mail of every participant when the shared HP reached 0. */
  defeatRewards: ShopPackPayloadSchema.prefault(pack([["DM", 100]], [{ quality: 3, quantity: 1 }])),
});

export type WorldBoss = z.infer<typeof WorldBossSchema>;
export type WorldBossDamageTier = z.infer<typeof WorldBossDamageTierSchema>;
export type WorldBossRankTier = z.infer<typeof WorldBossRankTierSchema>;
export type WorldBossConfig = z.infer<typeof WorldBossConfigSchema>;

/** Rules zod cannot express: unique ids, damage tiers ascending from 0, a usable formation. Throws on the first problem. */
export function validateWorldBossConfig(config: WorldBossConfig): void {
  for (const [label, entries] of [["boss", config.bosses], ["damage tier", config.damageTiers], ["rank tier", config.rankTiers]] as const) {
    const ids = new Set<string>();
    for (const entry of entries) {
      if (ids.has(entry.id)) throw new Error(`Duplicate world boss ${label} id: ${entry.id}`);
      ids.add(entry.id);
    }
  }
  config.damageTiers.forEach((tier, index) => {
    if (index === 0 && tier.minDamage !== 0) throw new Error(`The first world boss damage tier (${tier.id}) must have minDamage 0`);
    if (index > 0 && tier.minDamage <= config.damageTiers[index - 1].minDamage) {
      throw new Error(`World boss damage tiers must be sorted by minDamage (strictly ascending): ${tier.id}`);
    }
  });
  for (const tier of config.rankTiers) {
    if (tier.maxRank === 0 && tier.maxPercent === 0) throw new Error(`World boss rank tier ${tier.id} needs maxRank or maxPercent`);
  }
  if (config.activeDays > config.cycleDays) throw new Error("World boss activeDays cannot be greater than cycleDays");
  if (config.frontSlots + config.backSlots < 1) throw new Error("World boss formation has no slots");
}

let catalog: WorldBossConfig = WorldBossConfigSchema.parse({});

/** Parses and validates `world_boss.json` (throws on invalid data). */
export function parseWorldBossConfig(rawText: string): WorldBossConfig {
  const config = WorldBossConfigSchema.parse(camelizeKeys(JSON.parse(rawText)));
  validateWorldBossConfig(config);
  return config;
}

export function getWorldBossConfig(): WorldBossConfig {
  return catalog;
}

/** Replaces the in-memory config (tests / programmatic setups). */
export function setWorldBossConfig(next: WorldBossConfig): void {
  catalog = next;
}

export function loadWorldBossConfigOnce(): WorldBossConfig {
  const file = locateCatalogFile("world_boss.json");
  if (!file) {
    console.warn("[WorldBossConfig] world_boss.json not found; using the defaults.");
    return catalog;
  }
  catalog = parseWorldBossConfig(fs.readFileSync(file, "utf8"));
  console.log(`[WorldBossConfig] loaded ${catalog.bosses.length} bosses from: ${file}`);
  return catalog;
}

export async function reloadWorldBossConfigFromFile(filePath: string): Promise<WorldBossConfig> {
  catalog = parseWorldBossConfig(await fsp.readFile(filePath, "utf8"));
  console.log(`[WorldBossConfig] reloaded ${catalog.bosses.length} bosses from: ${filePath}`);
  return catalog;
}
