// In-memory artifact persistence (service tests).

import type { ArtifactSlot } from "../../src/config/ArtifactCatalog";
import type { ArtifactRecord, ArtifactRepository, NewArtifact } from "../../src/modules/artifact/artifact.ports";

export type OwnedArtifact = ArtifactRecord & { userId: string };

export class InMemoryArtifactRepository implements ArtifactRepository {
  rows: OwnedArtifact[] = [];
  /** `userId|characterUid` -> character id. */
  characters = new Map<string, string>();

  add(userId: string, artifact: Partial<ArtifactRecord> & { uid: string }): OwnedArtifact {
    const row: OwnedArtifact = {
      userId, slot: "Element", affinity: "fire_element", quality: 1, level: 0, mainStatType: "ATKFlat", mainStatValue: 10,
      lines: [], origin: null, locked: false, equippedToUid: null, ...artifact,
    };
    this.rows.push(row);
    return row;
  }

  row(uid: string): OwnedArtifact | undefined {
    return this.rows.find((entry) => entry.uid === uid);
  }

  private owned(userId: string): OwnedArtifact[] {
    return this.rows.filter((entry) => entry.userId === userId);
  }

  private static strip({ userId: _owner, ...record }: OwnedArtifact): ArtifactRecord {
    return { ...record, lines: record.lines.map((line) => ({ ...line })) };
  }

  async list(userId: string): Promise<ArtifactRecord[]> {
    return this.owned(userId).map(InMemoryArtifactRepository.strip);
  }
  async listEquippedOn(userId: string, uids: string[]): Promise<ArtifactRecord[]> {
    return this.owned(userId).filter((entry) => entry.equippedToUid && uids.includes(entry.equippedToUid)).map(InMemoryArtifactRepository.strip);
  }
  async lockInventory(userId: string): Promise<number> {
    return this.owned(userId).length;
  }
  async insert(userId: string, artifact: NewArtifact): Promise<void> {
    this.add(userId, artifact);
  }
  async lockByUids(userId: string, uids: string[]): Promise<ArtifactRecord[]> {
    return this.owned(userId).filter((entry) => uids.includes(entry.uid)).map(InMemoryArtifactRepository.strip);
  }
  async updateProgress(userId: string, uid: string, progress: Pick<ArtifactRecord, "level" | "mainStatValue" | "lines">): Promise<void> {
    Object.assign(this.owned(userId).find((entry) => entry.uid === uid) ?? {}, progress);
  }
  async delete(userId: string, uids: string[]): Promise<number> {
    const before = this.rows.length;
    this.rows = this.rows.filter((entry) => !(entry.userId === userId && uids.includes(entry.uid)));
    return before - this.rows.length;
  }
  async setLocked(userId: string, uid: string, locked: boolean): Promise<boolean> {
    const row = this.owned(userId).find((entry) => entry.uid === uid);
    if (row) row.locked = locked;
    return !!row;
  }
  async lockCharacterId(userId: string, characterUid: string): Promise<string | null> {
    return this.characters.get(`${userId}|${characterUid}`) ?? null;
  }
  async clearSlot(userId: string, characterUid: string, slot: ArtifactSlot): Promise<void> {
    for (const row of this.owned(userId)) if (row.equippedToUid === characterUid && row.slot === slot) row.equippedToUid = null;
  }
  async setEquipped(userId: string, uid: string, characterUid: string): Promise<void> {
    Object.assign(this.owned(userId).find((entry) => entry.uid === uid) ?? {}, { equippedToUid: characterUid });
  }

  snapshot(): unknown {
    return this.rows.map((entry) => ({ ...entry, lines: entry.lines.map((line) => ({ ...line })) }));
  }
  restore(state: unknown): void {
    this.rows = state as OwnedArtifact[];
  }
}
