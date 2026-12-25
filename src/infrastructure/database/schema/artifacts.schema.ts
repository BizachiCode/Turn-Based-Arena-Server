// Artifacts: the gear layer on top of the runes (docs/ARTIFACTS.md).
import { mysqlTable, char, varchar, tinyint, int, bigint, datetime, json, mysqlEnum, uniqueIndex, index } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { users } from "./accounts.schema";
import { userCharacters } from "./inventory.schema";

const now = sql`CURRENT_TIMESTAMP`;
const nowOnUpdate = sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`;

export const userArtifacts = mysqlTable("user_artifacts", {
  id: bigint("id", { mode: "number", unsigned: true }).primaryKey().autoincrement().notNull(),
  /** Public ULID used by the client. */
  publicUid: char("public_uid", { length: 26 }).notNull(),
  userId: char("user_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
  slot: mysqlEnum("slot", ["Element", "Role"]).notNull(),
  /** Element id or character role of the monsters that can wear it. */
  affinity: varchar("affinity", { length: 64 }).notNull(),
  /** 1 = Normal .. 5 = Legendary. */
  quality: tinyint("quality").notNull(),
  level: tinyint("level").notNull().default(0),
  mainStatType: varchar("main_stat_type", { length: 32 }).notNull(),
  mainStatValue: int("main_stat_value").notNull().default(0),
  /** `[{ effect, value, rolls }]` (whole percents). */
  lines: json("lines"),
  origin: varchar("origin", { length: 32 }),
  locked: tinyint("locked").notNull().default(0),
  /** The monster wearing it; selling or consuming the monster returns the artifact to the inventory. */
  equippedToUid: char("equipped_to_uid", { length: 26 }).references(() => userCharacters.publicUid, { onDelete: "set null" }),
  createdAt: datetime("created_at").notNull().default(now),
  updatedAt: datetime("updated_at").notNull().default(nowOnUpdate),
}, (t) => [
  uniqueIndex("uq_ua_public_uid").on(t.publicUid),
  uniqueIndex("uq_ua_equipped_char_slot").on(t.equippedToUid, t.slot),
  index("idx_ua_user").on(t.userId, t.id),
]);

/** One row per player, locked while artifacts are granted so the capacity check cannot race. */
export const userArtifactInventories = mysqlTable("user_artifact_inventories", {
  userId: char("user_id", { length: 36 }).primaryKey().notNull().references(() => users.id, { onDelete: "cascade" }),
  updatedAt: datetime("updated_at").notNull().default(nowOnUpdate),
});
