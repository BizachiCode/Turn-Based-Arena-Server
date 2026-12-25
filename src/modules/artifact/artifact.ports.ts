import type { ArtifactMainStat, ArtifactSlot } from "../../config/ArtifactCatalog.js";
import type { DbSession } from "../../shared/kernel/unit-of-work.js";
import type { ArtifactLineDto } from "./artifact.dto.js";

/** One owned artifact (`user_artifacts`). */
export type ArtifactRecord = {
  uid: string;
  slot: ArtifactSlot;
  affinity: string;
  quality: number;
  level: number;
  mainStatType: ArtifactMainStat;
  mainStatValue: number;
  lines: ArtifactLineDto[];
  origin: string | null;
  locked: boolean;
  equippedToUid: string | null;
};

/** Fields required to persist a newly generated artifact. */
export type NewArtifact = Omit<ArtifactRecord, "locked" | "equippedToUid">;

/** What to generate; omitted fields are rolled. */
export type ArtifactSpec = {
  slot?: string | null;
  affinity?: string | null;
  /** 1 = Normal .. 5 = Legendary. */
  quality?: number | null;
  origin?: string | null;
};

/** Persistence port for artifacts. Every method is scoped by the owner. */
export interface ArtifactRepository {
  list(userId: string): Promise<ArtifactRecord[]>;
  listEquippedOn(userId: string, characterUids: string[]): Promise<ArtifactRecord[]>;
  /** Ensures the capacity row exists, locks it and returns the artifacts owned. */
  lockInventory(userId: string, session: DbSession): Promise<number>;
  insert(userId: string, artifact: NewArtifact, session: DbSession): Promise<void>;
  /** The owned artifacts among `uids`, locked for update. */
  lockByUids(userId: string, uids: string[], session: DbSession): Promise<ArtifactRecord[]>;
  updateProgress(userId: string, uid: string, progress: Pick<ArtifactRecord, "level" | "mainStatValue" | "lines">, session: DbSession): Promise<void>;
  delete(userId: string, uids: string[], session: DbSession): Promise<number>;
  /** False when the player does not own the artifact. */
  setLocked(userId: string, uid: string, locked: boolean): Promise<boolean>;
  /** Character id of an owned monster (locked), null when not owned. */
  lockCharacterId(userId: string, characterUid: string, session: DbSession): Promise<string | null>;
  /** Takes off whatever artifact the monster wears in `slot`. */
  clearSlot(userId: string, characterUid: string, slot: ArtifactSlot, session: DbSession): Promise<void>;
  setEquipped(userId: string, uid: string, characterUid: string, session: DbSession): Promise<void>;
}

/** Element and role of a character (its artifact affinities); undefined for unknown characters. */
export type ArtifactWearer = { element: string | null; role: string | null };
export type ArtifactWearerLookup = (characterId: string) => ArtifactWearer | undefined;
