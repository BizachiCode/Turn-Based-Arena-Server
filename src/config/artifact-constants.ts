// Artifact vocabulary shared by the config schemas (Unity `ArtifactSlot`, `CharacterRole`, `ArtifactMainStat`, `ArtifactEffect`).

export const ARTIFACT_SLOTS = ["Element", "Role"] as const;
export type ArtifactSlot = (typeof ARTIFACT_SLOTS)[number];

/** Character roles (Unity `CharacterRole`): the affinities of the Role slot. */
export const CHARACTER_ROLES = ["Attack", "Defense", "HP", "Support"] as const;
export type CharacterRole = (typeof CHARACTER_ROLES)[number];

export const ARTIFACT_MAIN_STATS = ["HPFlat", "ATKFlat", "DEFFlat"] as const;
export type ArtifactMainStat = (typeof ARTIFACT_MAIN_STATS)[number];

/** Effect lines; values are whole percents (3 = 3%). Rules of each effect: docs/ARTIFACTS.md "Effects". */
export const ARTIFACT_EFFECTS = [
  "DamageDealt",
  "DamageReduction",
  "AdvantageDamage",
  "BossDamage",
  "HealingDone",
  "CritDamage",
  "Lifesteal",
  "Counterattack",
] as const;
export type ArtifactEffect = (typeof ARTIFACT_EFFECTS)[number];
