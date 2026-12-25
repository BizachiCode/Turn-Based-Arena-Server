import type { ArtifactDto, ArtifactLineDto } from "./artifact.dto.js";
import type { ArtifactRecord, NewArtifact } from "./artifact.ports.js";

/** Parses the `lines` JSON column (MySQL returns arrays, MariaDB returns strings). */
export function parseArtifactLines(raw: unknown): ArtifactLineDto[] {
  if (!raw) return [];
  try {
    const value = Buffer.isBuffer(raw) ? raw.toString("utf8") : raw;
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? (parsed as ArtifactLineDto[]) : [];
  } catch {
    return [];
  }
}

export function toArtifactDto(artifact: NewArtifact & Partial<ArtifactRecord>): ArtifactDto {
  return {
    uid: artifact.uid,
    slot: artifact.slot,
    affinity: artifact.affinity,
    quality: artifact.quality,
    level: artifact.level,
    mainStatType: artifact.mainStatType,
    mainStatValue: artifact.mainStatValue,
    lines: artifact.lines,
    origin: artifact.origin ?? null,
    locked: artifact.locked === true,
    equippedToUid: artifact.equippedToUid ?? null,
  };
}
