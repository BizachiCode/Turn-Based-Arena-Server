// World Boss: shared events, the damage of every player and the attacks (docs/WORLD_BOSS.md).
import { mysqlTable, char, varchar, tinyint, int, bigint, datetime, json, index, primaryKey, foreignKey } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { users } from "./accounts.schema";

const now = sql`CURRENT_TIMESTAMP`;

export const worldBossEvents = mysqlTable("world_boss_events", {
  eventNumber: int("event_number").primaryKey().notNull(),
  bossId: varchar("boss_id", { length: 48 }).notNull(),
  maxHp: bigint("max_hp", { mode: "number" }).notNull(),
  hp: bigint("hp", { mode: "number" }).notNull(),
  /** Players with at least one counted attack. */
  participants: int("participants").notNull().default(0),
  defeatedAt: datetime("defeated_at"),
  /** End of the event plus the settle delay; the rewards are mailed from here on. */
  settlesAt: datetime("settles_at").notNull(),
  createdAt: datetime("created_at").notNull().default(now),
});

export const worldBossPlayers = mysqlTable("world_boss_players", {
  eventNumber: int("event_number").notNull(),
  userId: char("user_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
  totalDamage: bigint("total_damage", { mode: "number" }).notNull().default(0),
  bestDamage: bigint("best_damage", { mode: "number" }).notNull().default(0),
  /** Counted attacks of the event. */
  attacks: int("attacks").notNull().default(0),
  /** Game day (`YYYY-MM-DD`) of `attacks_today`. */
  dayKey: varchar("day_key", { length: 10 }).notNull().default(""),
  attacksToday: int("attacks_today").notNull().default(0),
  /** When the current total was reached (tie-break: the earliest wins). */
  scoredAt: datetime("scored_at", { fsp: 3 }),
  settled: tinyint("settled").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.eventNumber, t.userId] }),
  // Named: the generated name is longer than the 64 characters MySQL allows.
  foreignKey({ name: "fk_wbp_event", columns: [t.eventNumber], foreignColumns: [worldBossEvents.eventNumber] }).onDelete("cascade"),
  index("idx_wbp_ranking").on(t.eventNumber, t.totalDamage),
  index("idx_wbp_unsettled").on(t.settled, t.eventNumber),
]);

export const worldBossBattles = mysqlTable("world_boss_battles", {
  battleId: char("battle_id", { length: 26 }).primaryKey().notNull(),
  userId: char("user_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
  eventNumber: int("event_number").notNull(),
  damage: bigint("damage", { mode: "number" }).notNull().default(0),
  resultJson: json("result_json"),
  createdAt: datetime("created_at").notNull().default(now),
  /** Null while the battle runs (or when the server stopped during it). */
  finishedAt: datetime("finished_at"),
}, (t) => [
  foreignKey({ name: "fk_wbb_event", columns: [t.eventNumber], foreignColumns: [worldBossEvents.eventNumber] }).onDelete("cascade"),
  index("idx_wbb_user").on(t.userId, t.createdAt),
  index("idx_wbb_created").on(t.createdAt),
]);
