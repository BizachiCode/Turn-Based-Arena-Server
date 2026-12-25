// Drizzle implementation of the World Boss persistence port.

import { and, asc, count, desc, eq, gt, lt, lte, or, sql } from "drizzle-orm";
import type { DbSession } from "../../shared/kernel/unit-of-work.js";
import type { Database } from "../../infrastructure/database/drizzle.js";
import { DrizzleRepository } from "../../infrastructure/database/drizzle-unit-of-work.js";
import { userProfile, users, worldBossBattles, worldBossEvents, worldBossPlayers } from "../../infrastructure/database/schema/index.js";
import type {
  WorldBossBattleRecord,
  WorldBossEventRecord,
  WorldBossPlayerRecord,
  WorldBossRankingRow,
  WorldBossRepository,
} from "./world-boss.ports.js";

const eventColumns = {
  eventNumber: worldBossEvents.eventNumber,
  bossId: worldBossEvents.bossId,
  maxHp: worldBossEvents.maxHp,
  hp: worldBossEvents.hp,
  participants: worldBossEvents.participants,
  defeatedAt: worldBossEvents.defeatedAt,
  settlesAt: worldBossEvents.settlesAt,
};

const playerColumns = {
  eventNumber: worldBossPlayers.eventNumber,
  userId: worldBossPlayers.userId,
  totalDamage: worldBossPlayers.totalDamage,
  bestDamage: worldBossPlayers.bestDamage,
  attacks: worldBossPlayers.attacks,
  dayKey: worldBossPlayers.dayKey,
  attacksToday: worldBossPlayers.attacksToday,
  settled: worldBossPlayers.settled,
};

/** JSON columns come back parsed from MySQL and as text from MariaDB. */
function parseJson(value: unknown): unknown | null {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export class DrizzleWorldBossRepository extends DrizzleRepository implements WorldBossRepository {
  constructor(database: Database) {
    super(database);
  }

  async findEvent(eventNumber: number, session?: DbSession): Promise<WorldBossEventRecord | null> {
    const [row] = await this.db(session).select(eventColumns).from(worldBossEvents).where(eq(worldBossEvents.eventNumber, eventNumber)).limit(1);
    return row ?? null;
  }

  async ensureEvent(event: Pick<WorldBossEventRecord, "eventNumber" | "bossId" | "maxHp" | "settlesAt">, session?: DbSession): Promise<WorldBossEventRecord> {
    const existing = await this.findEvent(event.eventNumber, session);
    if (existing) return existing;
    await this.db(session).insert(worldBossEvents).ignore().values({ ...event, hp: event.maxHp });
    return (await this.findEvent(event.eventNumber, session))!;
  }

  async applyDamage(eventNumber: number, damage: number, newParticipant: boolean, at: Date, session: DbSession): Promise<WorldBossEventRecord> {
    const db = this.db(session);
    const [current] = await db.select(eventColumns).from(worldBossEvents).where(eq(worldBossEvents.eventNumber, eventNumber)).for("update");
    const hp = Math.max(0, current.hp - damage);
    const next = {
      hp,
      participants: current.participants + (newParticipant ? 1 : 0),
      defeatedAt: current.defeatedAt ?? (hp === 0 ? at : null),
    };
    await db.update(worldBossEvents).set(next).where(eq(worldBossEvents.eventNumber, eventNumber));
    return { ...current, ...next };
  }

  async findPlayer(eventNumber: number, userId: string, session?: DbSession): Promise<WorldBossPlayerRecord | null> {
    const [row] = await this.db(session).select(playerColumns).from(worldBossPlayers).where(this.player(eventNumber, userId)).limit(1);
    return row ? { ...row, settled: row.settled === 1 } : null;
  }

  async lockPlayer(eventNumber: number, userId: string, session: DbSession): Promise<WorldBossPlayerRecord> {
    const db = this.db(session);
    await db.insert(worldBossPlayers).ignore().values({ eventNumber, userId });
    const [row] = await db.select(playerColumns).from(worldBossPlayers).where(this.player(eventNumber, userId)).for("update");
    return { ...row, settled: row.settled === 1 };
  }

  async saveAttempts(eventNumber: number, userId: string, dayKey: string, attacksToday: number, session: DbSession): Promise<void> {
    await this.db(session).update(worldBossPlayers).set({ dayKey, attacksToday }).where(this.player(eventNumber, userId));
  }

  async saveDamage(eventNumber: number, userId: string, totals: Pick<WorldBossPlayerRecord, "totalDamage" | "bestDamage" | "attacks">, at: Date, session: DbSession): Promise<void> {
    await this.db(session).update(worldBossPlayers).set({ ...totals, scoredAt: at }).where(this.player(eventNumber, userId));
  }

  async markSettled(eventNumber: number, userId: string, session: DbSession): Promise<void> {
    await this.db(session).update(worldBossPlayers).set({ settled: 1 }).where(this.player(eventNumber, userId));
  }

  async rankOf(eventNumber: number, userId: string, session?: DbSession): Promise<number | null> {
    const db = this.db(session);
    const [mine] = await db.select({ damage: worldBossPlayers.totalDamage, attacks: worldBossPlayers.attacks, scoredAt: worldBossPlayers.scoredAt })
      .from(worldBossPlayers).where(this.player(eventNumber, userId)).limit(1);
    if (!mine || mine.attacks === 0) return null;
    const earlier = mine.scoredAt
      ? and(eq(worldBossPlayers.totalDamage, mine.damage), or(
        lt(worldBossPlayers.scoredAt, mine.scoredAt),
        and(eq(worldBossPlayers.scoredAt, mine.scoredAt), lt(worldBossPlayers.userId, userId)),
      ))
      : undefined;
    const [ahead] = await db.select({ value: count() }).from(worldBossPlayers).innerJoin(users, eq(users.id, worldBossPlayers.userId))
      .where(and(
        eq(worldBossPlayers.eventNumber, eventNumber),
        gt(worldBossPlayers.attacks, 0),
        eq(users.isBanned, 0),
        or(gt(worldBossPlayers.totalDamage, mine.damage), earlier),
      ));
    return Number(ahead?.value ?? 0) + 1;
  }

  async top(eventNumber: number, limit: number): Promise<WorldBossRankingRow[]> {
    return this.database.select({
      userId: worldBossPlayers.userId,
      name: sql<string>`coalesce(${userProfile.name}, '')`,
      iconId: userProfile.iconId,
      level: sql<number>`coalesce(${userProfile.level}, 1)`.mapWith(Number),
      damage: worldBossPlayers.totalDamage,
    }).from(worldBossPlayers)
      .innerJoin(users, eq(users.id, worldBossPlayers.userId))
      .leftJoin(userProfile, eq(userProfile.userId, worldBossPlayers.userId))
      .where(and(eq(worldBossPlayers.eventNumber, eventNumber), gt(worldBossPlayers.attacks, 0), eq(users.isBanned, 0)))
      .orderBy(desc(worldBossPlayers.totalDamage), asc(worldBossPlayers.scoredAt), asc(worldBossPlayers.userId))
      .limit(limit);
  }

  async insertBattle(battle: { battleId: string; userId: string; eventNumber: number }, session: DbSession): Promise<void> {
    await this.db(session).insert(worldBossBattles).values(battle);
  }

  async lockBattle(battleId: string, userId: string, session: DbSession): Promise<WorldBossBattleRecord | null> {
    const [row] = await this.db(session).select({
      battleId: worldBossBattles.battleId,
      eventNumber: worldBossBattles.eventNumber,
      result: worldBossBattles.resultJson,
      finishedAt: worldBossBattles.finishedAt,
    }).from(worldBossBattles)
      .where(and(eq(worldBossBattles.battleId, battleId), eq(worldBossBattles.userId, userId))).limit(1).for("update");
    return row ? { battleId: row.battleId, eventNumber: row.eventNumber, result: row.finishedAt ? parseJson(row.result) : null } : null;
  }

  async finishBattle(battleId: string, damage: number, result: unknown, at: Date, session: DbSession): Promise<void> {
    await this.db(session).update(worldBossBattles).set({ damage, resultJson: result, finishedAt: at }).where(eq(worldBossBattles.battleId, battleId));
  }

  async listUnsettled(now: Date, limit: number, userId?: string): Promise<Array<{ eventNumber: number; userId: string }>> {
    return this.database.select({ eventNumber: worldBossPlayers.eventNumber, userId: worldBossPlayers.userId })
      .from(worldBossPlayers).innerJoin(worldBossEvents, eq(worldBossEvents.eventNumber, worldBossPlayers.eventNumber))
      .where(and(eq(worldBossPlayers.settled, 0), lte(worldBossEvents.settlesAt, now), userId ? eq(worldBossPlayers.userId, userId) : undefined))
      .orderBy(asc(worldBossPlayers.eventNumber))
      .limit(limit);
  }

  private player(eventNumber: number, userId: string) {
    return and(eq(worldBossPlayers.eventNumber, eventNumber), eq(worldBossPlayers.userId, userId));
  }
}
