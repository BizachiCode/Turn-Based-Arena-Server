// Artifact effects read by the damage and heal formulas (`unit.metadata.artifactEffects`, fractions: 0.03 = 3%).
// Mirrored by the Unity `BattleArtifactEffects`.

import type { BattleUnitState } from "./battle-state";

export type BattleArtifactEffects = {
  /** Added to every hit. */
  damageDealt: number;
  /** Removed from every hit received (capped at {@link MAX_ARTIFACT_DAMAGE_REDUCTION}). */
  damageReduction: number;
  /** Added to hits on a target the attacker's element beats. */
  advantageDamage: number;
  /** Added to hits on boss units. */
  bossDamage: number;
  /** Added to the heals of the unit's skills. */
  healingDone: number;
};

/** Artifacts never remove more than half of a hit. */
export const MAX_ARTIFACT_DAMAGE_REDUCTION = 0.5;

export function createEmptyBattleArtifactEffects(): BattleArtifactEffects {
  return { damageDealt: 0, damageReduction: 0, advantageDamage: 0, bossDamage: 0, healingDone: 0 };
}

function readFraction(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

export function readBattleArtifactEffects(raw: unknown): BattleArtifactEffects {
  if (!raw || typeof raw !== "object") return createEmptyBattleArtifactEffects();
  const source = raw as Record<string, unknown>;
  return {
    damageDealt: readFraction(source.damageDealt),
    damageReduction: readFraction(source.damageReduction),
    advantageDamage: readFraction(source.advantageDamage),
    bossDamage: readFraction(source.bossDamage),
    healingDone: readFraction(source.healingDone),
  };
}

/**
 * Damage multiplier of the artifacts of both units for one hit:
 * `(1 + dealt + advantage + boss) * (1 - min(0.5, reduction))`. Exactly 1 without artifacts.
 */
export function computeArtifactDamageMultiplier(attacker: BattleUnitState, defender: BattleUnitState, elementRelation: number): number {
  const own = readBattleArtifactEffects(attacker.metadata?.artifactEffects);
  const other = readBattleArtifactEffects(defender.metadata?.artifactEffects);
  let bonus = own.damageDealt;
  if (elementRelation > 0) bonus += own.advantageDamage;
  if (defender.isBoss) bonus += own.bossDamage;
  return (1 + bonus) * (1 - Math.min(MAX_ARTIFACT_DAMAGE_REDUCTION, other.damageReduction));
}

/** Heal multiplier of the healer's artifacts (`1 + healingDone`). */
export function computeArtifactHealMultiplier(source: BattleUnitState): number {
  return 1 + readBattleArtifactEffects(source.metadata?.artifactEffects).healingDone;
}
