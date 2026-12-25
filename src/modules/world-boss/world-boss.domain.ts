// Pure World Boss rules (mirrored by the Unity `WorldBossRules`, see docs/WORLD_BOSS.md): event windows, damage and
// rank tiers, reward merging.

import type { WorldBoss, WorldBossConfig, WorldBossDamageTier, WorldBossRankTier } from "../../config/WorldBossCatalog.js";
import type { ShopPackPayload } from "../../config/ShopCatalog.js";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** One event: `number` 1 starts at the anchor; times are unix ms. */
export type WorldBossWindow = {
  number: number;
  startsAt: number;
  /** Attacks are closed from here on. */
  endsAt: number;
  /** Rewards are sent from here on (running battles had time to finish). */
  settlesAt: number;
  /** Start of the next event. */
  nextStartsAt: number;
};

export function worldBossWindow(config: WorldBossConfig, eventNumber: number): WorldBossWindow {
  const startsAt = Date.parse(config.anchor) + (eventNumber - 1) * config.cycleDays * DAY_MS;
  const endsAt = startsAt + Math.min(config.activeDays, config.cycleDays) * DAY_MS;
  return {
    number: eventNumber,
    startsAt,
    endsAt,
    settlesAt: endsAt + config.settleDelayMinutes * MINUTE_MS,
    nextStartsAt: startsAt + config.cycleDays * DAY_MS,
  };
}

/** Event of the cycle containing `nowMs` (the first one before the anchor). */
export function worldBossWindowAt(config: WorldBossConfig, nowMs: number): WorldBossWindow {
  const index = Math.floor((nowMs - Date.parse(config.anchor)) / (config.cycleDays * DAY_MS));
  return worldBossWindow(config, Math.max(0, index) + 1);
}

export function isWorldBossOpen(window: WorldBossWindow, nowMs: number): boolean {
  return nowMs >= window.startsAt && nowMs < window.endsAt;
}

/** Boss of an event: the list repeats. */
export function bossOfEvent(config: WorldBossConfig, eventNumber: number): WorldBoss {
  return config.bosses[(Math.max(1, eventNumber) - 1) % config.bosses.length];
}

/** Highest damage tier reached (the first one starts at 0). */
export function damageTierFor(tiers: readonly WorldBossDamageTier[], damage: number): WorldBossDamageTier {
  let reached = tiers[0];
  for (const tier of tiers) if (damage >= tier.minDamage) reached = tier;
  return reached;
}

/** First rank tier reached with the final rank (null = none configured for it). */
export function rankTierFor(tiers: readonly WorldBossRankTier[], rank: number, participants: number): WorldBossRankTier | null {
  const percent = participants > 0 ? (rank * 100) / participants : 100;
  return tiers.find((tier) => (tier.maxRank > 0 && rank <= tier.maxRank) || (tier.maxPercent > 0 && percent <= tier.maxPercent)) ?? null;
}

/** Both bundles in one (currencies are merged by id). */
export function mergeBundles(first: ShopPackPayload, second: ShopPackPayload): ShopPackPayload {
  const currencies = new Map<string, number>();
  for (const entry of [...first.currencies, ...second.currencies]) {
    currencies.set(entry.currencyId, (currencies.get(entry.currencyId) ?? 0) + Number(entry.amount));
  }
  return {
    currencies: [...currencies].map(([currencyId, amount]) => ({ currencyId, amount })),
    characters: [...first.characters, ...second.characters],
    constructions: [...first.constructions, ...second.constructions],
    scrolls: [...first.scrolls, ...second.scrolls],
    runes: [...first.runes, ...second.runes],
    artifacts: [...first.artifacts, ...second.artifacts],
  };
}
