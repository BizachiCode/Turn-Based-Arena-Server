// Drizzle implementation of the artifact persistence port.

import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { ArtifactMainStat, ArtifactSlot } from "../../config/ArtifactCatalog.js";
import type { DbSession } from "../../shared/kernel/unit-of-work.js";
import type { Database } from "../../infrastructure/database/drizzle.js";
import { affectedRows, DrizzleRepository } from "../../infrastructure/database/drizzle-unit-of-work.js";
import { userArtifactInventories, userArtifacts, userCharacters } from "../../infrastructure/database/schema/index.js";
import { parseArtifactLines } from "./artifact.mapper.js";
import type { ArtifactRecord, ArtifactRepository, NewArtifact } from "./artifact.ports.js";

const columns = {
  uid: userArtifacts.publicUid,
  slot: userArtifacts.slot,
  affinity: userArtifacts.affinity,
  quality: userArtifacts.quality,
  level: userArtifacts.level,
  mainStatType: userArtifacts.mainStatType,
  mainStatValue: userArtifacts.mainStatValue,
  lines: userArtifacts.lines,
  origin: userArtifacts.origin,
  locked: userArtifacts.locked,
  equippedToUid: userArtifacts.equippedToUid,
};

type Row = { [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] };

function toRecord(row: Row): ArtifactRecord {
  return {
    ...row,
    slot: row.slot as ArtifactSlot,
    mainStatType: row.mainStatType as ArtifactMainStat,
    lines: parseArtifactLines(row.lines),
    locked: row.locked === 1,
  };
}

export class DrizzleArtifactRepository extends DrizzleRepository implements ArtifactRepository {
  constructor(database: Database) {
    super(database);
  }

  async list(userId: string): Promise<ArtifactRecord[]> {
    const rows = await this.database.select(columns).from(userArtifacts).where(eq(userArtifacts.userId, userId)).orderBy(asc(userArtifacts.id));
    return rows.map(toRecord);
  }

  async listEquippedOn(userId: string, characterUids: string[]): Promise<ArtifactRecord[]> {
    if (characterUids.length === 0) return [];
    const rows = await this.database.select(columns).from(userArtifacts)
      .where(and(eq(userArtifacts.userId, userId), inArray(userArtifacts.equippedToUid, characterUids)));
    return rows.map(toRecord);
  }

  async lockInventory(userId: string, session: DbSession): Promise<number> {
    const db = this.db(session);
    await db.insert(userArtifactInventories).ignore().values({ userId });
    await db.select({ userId: userArtifactInventories.userId }).from(userArtifactInventories)
      .where(eq(userArtifactInventories.userId, userId)).for("update");
    const [owned] = await db.select({ value: count() }).from(userArtifacts).where(eq(userArtifacts.userId, userId));
    return Number(owned?.value ?? 0);
  }

  async insert(userId: string, artifact: NewArtifact, session: DbSession): Promise<void> {
    const { uid, ...values } = artifact;
    await this.db(session).insert(userArtifacts).values({ ...values, publicUid: uid, userId });
  }

  async lockByUids(userId: string, uids: string[], session: DbSession): Promise<ArtifactRecord[]> {
    if (uids.length === 0) return [];
    const rows = await this.db(session).select(columns).from(userArtifacts)
      .where(and(eq(userArtifacts.userId, userId), inArray(userArtifacts.publicUid, uids)))
      .orderBy(asc(userArtifacts.id)).for("update");
    return rows.map(toRecord);
  }

  async updateProgress(userId: string, uid: string, progress: Pick<ArtifactRecord, "level" | "mainStatValue" | "lines">, session: DbSession): Promise<void> {
    await this.db(session).update(userArtifacts)
      .set({ level: progress.level, mainStatValue: progress.mainStatValue, lines: progress.lines })
      .where(this.owned(userId, uid));
  }

  async delete(userId: string, uids: string[], session: DbSession): Promise<number> {
    if (uids.length === 0) return 0;
    return affectedRows(await this.db(session).delete(userArtifacts)
      .where(and(eq(userArtifacts.userId, userId), inArray(userArtifacts.publicUid, uids))));
  }

  async setLocked(userId: string, uid: string, locked: boolean): Promise<boolean> {
    // MySQL reports 0 affected rows for no-op updates, so existence is checked explicitly.
    const [row] = await this.database.select({ uid: userArtifacts.publicUid }).from(userArtifacts).where(this.owned(userId, uid)).limit(1);
    if (!row) return false;
    await this.database.update(userArtifacts).set({ locked: locked ? 1 : 0 }).where(this.owned(userId, uid));
    return true;
  }

  async lockCharacterId(userId: string, characterUid: string, session: DbSession): Promise<string | null> {
    const [row] = await this.db(session).select({ characterId: userCharacters.characterId }).from(userCharacters)
      .where(and(eq(userCharacters.publicUid, characterUid), eq(userCharacters.userId, userId))).limit(1).for("update");
    return row?.characterId ?? null;
  }

  async clearSlot(userId: string, characterUid: string, slot: ArtifactSlot, session: DbSession): Promise<void> {
    await this.db(session).update(userArtifacts).set({ equippedToUid: null }).where(and(
      eq(userArtifacts.userId, userId),
      eq(userArtifacts.equippedToUid, characterUid),
      eq(userArtifacts.slot, slot),
    ));
  }

  async setEquipped(userId: string, uid: string, characterUid: string, session: DbSession): Promise<void> {
    await this.db(session).update(userArtifacts).set({ equippedToUid: characterUid }).where(this.owned(userId, uid));
  }

  private owned(userId: string, uid: string) {
    return and(eq(userArtifacts.publicUid, uid), eq(userArtifacts.userId, userId));
  }
}
