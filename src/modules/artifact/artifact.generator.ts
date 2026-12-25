// Artifact generation and upgrade rules (pure, randomness injected). Mirrored by the Unity `ArtifactRules`.

import {
  ARTIFACT_SLOTS,
  CHARACTER_ROLES,
  type ArtifactConfig,
  type ArtifactEffectRule,
  type ArtifactMainStatRule,
  type ArtifactSlot,
} from "../../config/ArtifactCatalog.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ErrorCode } from "../../shared/errors/error-codes.js";
import { pickOne, pickWeighted, type RandomSource } from "../../shared/kernel/random.js";
import type { ArtifactLineDto } from "./artifact.dto.js";
import type { ArtifactRecord, ArtifactSpec, NewArtifact } from "./artifact.ports.js";

/** Main stat at a level: `base + perLevel * level`, plus the bonus of the maximum level. */
export function artifactMainStatValue(rule: ArtifactMainStatRule | undefined, level: number, maxLevel: number): number {
  if (!rule) return 0;
  const clamped = Math.max(0, Math.min(maxLevel, Math.floor(level)));
  return rule.base + rule.perLevel * clamped + (clamped >= maxLevel ? rule.maxLevelBonus : 0);
}

/** Cost of leaving `level` (the last configured cost repeats). */
export function artifactUpgradeCost(config: ArtifactConfig, level: number): number {
  const costs = config.upgradeCosts;
  return costs[Math.max(0, Math.min(costs.length - 1, Math.floor(level)))] ?? 0;
}

export function artifactSellPrice(config: ArtifactConfig, artifact: Pick<ArtifactRecord, "quality" | "level">): number {
  return config.sell.perQuality * Math.max(1, artifact.quality) + config.sell.perLevel * Math.max(0, artifact.level);
}

/** Affinities an artifact of `slot` can have. */
export function artifactAffinities(config: ArtifactConfig, slot: ArtifactSlot): readonly string[] {
  return slot === "Element" ? config.elements : CHARACTER_ROLES;
}

export class ArtifactGenerator {
  constructor(
    private readonly config: () => ArtifactConfig,
    private readonly random: RandomSource,
  ) {}

  /** Rolls an artifact; fixed fields of `spec` are kept (unknown slot / affinity: `ARTIFACT_INVALID_PAYLOAD`). */
  generate(spec: ArtifactSpec, uid: string): NewArtifact {
    const config = this.config();
    if (spec.affinity && !spec.slot) throw new AppError(ErrorCode.ARTIFACT_INVALID_PAYLOAD, { detail: "AFFINITY_WITHOUT_SLOT" });
    const slot = spec.slot ? ARTIFACT_SLOTS.find((entry) => entry === spec.slot) : pickOne(this.random, ARTIFACT_SLOTS);
    if (!slot) throw new AppError(ErrorCode.ARTIFACT_INVALID_PAYLOAD, { detail: "UNKNOWN_SLOT" });

    const affinities = artifactAffinities(config, slot);
    if (spec.affinity && !affinities.includes(spec.affinity)) {
      throw new AppError(ErrorCode.ARTIFACT_INVALID_PAYLOAD, { detail: "UNKNOWN_AFFINITY" });
    }
    const affinity = spec.affinity || pickOne(this.random, affinities);

    const quality = spec.quality
      ? Math.max(1, Math.min(5, Math.floor(spec.quality)))
      : pickWeighted(this.random, config.qualities.map((entry, index) => ({ quality: index + 1, weight: entry.weight }))).quality;
    const main = pickOne(this.random, config.mainStats);

    const lines: ArtifactLineDto[] = [];
    const wanted = Math.min(config.maxLines, config.qualities[quality - 1]?.initialLines ?? 0);
    while (lines.length < wanted) {
      const line = this.rollNewLine(config, slot, lines);
      if (!line) break;
      lines.push(line);
    }

    return {
      uid,
      slot,
      affinity,
      quality,
      level: 0,
      mainStatType: main.stat,
      mainStatValue: artifactMainStatValue(main, 0, config.maxLevel),
      lines,
      origin: spec.origin ?? null,
    };
  }

  /** The artifact after gaining `levels` levels (stops at the maximum level; upgrades never fail). */
  upgrade(artifact: ArtifactRecord, levels: number): Pick<ArtifactRecord, "level" | "mainStatValue" | "lines"> {
    const config = this.config();
    const lines = artifact.lines.map((line) => ({ ...line }));
    let level = artifact.level;
    for (let step = 0; step < levels && level < config.maxLevel; step += 1) {
      level += 1;
      if (!config.breakpoints.includes(level)) continue;
      const added = lines.length < config.maxLines ? this.rollNewLine(config, artifact.slot, lines) : null;
      if (added) lines.push(added);
      else this.improveLine(config, lines);
    }
    const main = config.mainStats.find((rule) => rule.stat === artifact.mainStatType);
    return { level, mainStatValue: main ? artifactMainStatValue(main, level, config.maxLevel) : artifact.mainStatValue, lines };
  }

  /** A line with an effect the artifact does not have yet (null when none is left). */
  private rollNewLine(config: ArtifactConfig, slot: ArtifactSlot, lines: ArtifactLineDto[]): ArtifactLineDto | null {
    const candidates = config.effects.filter((rule) => rule.slots.includes(slot) && !lines.some((line) => line.effect === rule.effect));
    if (candidates.length === 0) return null;
    const rule = pickOne(this.random, candidates);
    return { effect: rule.effect, value: this.rollValue(rule), rolls: 1 };
  }

  /** Improves a random line whose effect is still configured. */
  private improveLine(config: ArtifactConfig, lines: ArtifactLineDto[]): void {
    const improvable = lines.filter((line) => config.effects.some((rule) => rule.effect === line.effect));
    if (improvable.length === 0) return;
    const line = pickOne(this.random, improvable);
    line.value += this.rollValue(config.effects.find((rule) => rule.effect === line.effect)!);
    line.rolls += 1;
  }

  private rollValue(rule: ArtifactEffectRule): number {
    return rule.min + this.random.int(rule.max - rule.min + 1);
  }
}
