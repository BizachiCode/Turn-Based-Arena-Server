import type { DbSession } from "../../shared/kernel/unit-of-work.js";

/** Shared state of one event (`world_boss_events`). */
export type WorldBossEventRecord = {
  eventNumber: number;
  bossId: string;
  maxHp: number;
  hp: number;
  participants: number;
  defeatedAt: Date | null;
  /** The rewards of the event are sent from this instant on. */
  settlesAt: Date;
};

/** One player in one event (`world_boss_players`). */
export type WorldBossPlayerRecord = {
  eventNumber: number;
  userId: string;
  totalDamage: number;
  bestDamage: number;
  attacks: number;
  /** Game day of `attacksToday`. */
  dayKey: string;
  attacksToday: number;
  settled: boolean;
};

export type WorldBossBattleRecord = {
  battleId: string;
  eventNumber: number;
  /** Stored result of a settled battle (null while it runs). */
  result: unknown | null;
};

export type WorldBossRankingRow = { userId: string; name: string; iconId: string | null; level: number; damage: number };

/** Persistence port of the World Boss. */
export interface WorldBossRepository {
  findEvent(eventNumber: number, session?: DbSession): Promise<WorldBossEventRecord | null>;
  /** Creates the event when it does not exist yet and returns the stored one. */
  ensureEvent(event: Pick<WorldBossEventRecord, "eventNumber" | "bossId" | "maxHp" | "settlesAt">, session?: DbSession): Promise<WorldBossEventRecord>;
  /** Removes HP (never below 0), stamps the defeat and counts a new participant; returns the event after the change. */
  applyDamage(eventNumber: number, damage: number, newParticipant: boolean, at: Date, session: DbSession): Promise<WorldBossEventRecord>;

  findPlayer(eventNumber: number, userId: string, session?: DbSession): Promise<WorldBossPlayerRecord | null>;
  /** Creates the row when needed and locks it. */
  lockPlayer(eventNumber: number, userId: string, session: DbSession): Promise<WorldBossPlayerRecord>;
  saveAttempts(eventNumber: number, userId: string, dayKey: string, attacksToday: number, session: DbSession): Promise<void>;
  saveDamage(eventNumber: number, userId: string, totals: Pick<WorldBossPlayerRecord, "totalDamage" | "bestDamage" | "attacks">, at: Date, session: DbSession): Promise<void>;
  markSettled(eventNumber: number, userId: string, session: DbSession): Promise<void>;

  /** 1-based rank of a player who attacked (ties: who got there first), null without damage in the event. */
  rankOf(eventNumber: number, userId: string, session?: DbSession): Promise<number | null>;
  top(eventNumber: number, limit: number): Promise<WorldBossRankingRow[]>;

  insertBattle(battle: { battleId: string; userId: string; eventNumber: number }, session: DbSession): Promise<void>;
  lockBattle(battleId: string, userId: string, session: DbSession): Promise<WorldBossBattleRecord | null>;
  finishBattle(battleId: string, damage: number, result: unknown, at: Date, session: DbSession): Promise<void>;

  /** Players whose rewards of an ended event were not sent yet, oldest event first. */
  listUnsettled(now: Date, limit: number, userId?: string): Promise<Array<{ eventNumber: number; userId: string }>>;
}
