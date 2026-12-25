import assert from "node:assert/strict";

import type { CharacterDTO } from "../src/config/DTO/characterCatalogDto";
import type { ArtifactDto, ArtifactLineDto } from "../src/modules/artifact/artifact.dto";
import {
  buildPlayerBattleStats,
  computeArtifactDamageMultiplier,
  computeArtifactHealMultiplier,
  hpScalingBasisOf,
  readBattleArtifactEffects,
  type BattleUnitState,
} from "../src/modules/battle-core";

const character: CharacterDTO = {
  id: "artifact-test", element: "fire_element", role: "Attack", naturalStars: 3,
  baseStats: { hp: 1000, atk: 100, def: 80, spd: 100, sh: 0, cr: 0.15, cd: 1.5, res: 0.15, acc: 0, eva: 0 },
  starOverrides: [], skillIds: [], passiveIds: [], skills: [], awakenings: [],
};

const artifact = (slot: "Element" | "Role", main: ArtifactDto["mainStatType"], value: number, lines: ArtifactLineDto[]): ArtifactDto => ({
  uid: `${slot}-1`, slot, affinity: slot === "Element" ? "fire_element" : "Attack", quality: 5, level: 15,
  mainStatType: main, mainStatValue: value, lines, origin: null, locked: false, equippedToUid: "m1",
});
const line = (effect: ArtifactLineDto["effect"], value: number): ArtifactLineDto => ({ effect, value, rolls: 1 });
const unit = (artifactEffects: object, extra: object = {}) => ({ isBoss: false, metadata: { artifactEffects }, ...extra }) as unknown as BattleUnitState;

describe("Artifact battle effects", () => {
  it("adds the main stats and the effect lines to a unit without runes", () => {
    const build = buildPlayerBattleStats({
      character, star: 3, level: 1, awakeningIndex: 0,
      equippedArtifacts: [
        artifact("Element", "HPFlat", 1500, [line("CritDamage", 8), line("Lifesteal", 3), line("DamageDealt", 5)]),
        artifact("Role", "ATKFlat", 100, [line("Counterattack", 6), line("DamageDealt", 2), line("BossDamage", 9), line("HealingDone", 4)]),
      ],
    });
    assert.deepEqual([build.finalStats.hp, build.finalStats.atk, build.baseStats.hp], [2500, 200, 1000]);
    assert.ok(Math.abs(build.finalStats.cd - 1.58) < 1e-9);
    assert.ok(Math.abs(build.setEffects.lifestealPercent - 0.03) < 1e-9);
    assert.ok(Math.abs(build.setEffects.counterattackChance - 0.06) < 1e-9);
    assert.ok(Math.abs(build.artifactEffects.damageDealt - 0.07) < 1e-9);
    assert.deepEqual([build.artifactEffects.bossDamage, build.artifactEffects.healingDone, build.artifactEffects.damageReduction], [0.09, 0.04, 0]);
  });

  it("changes nothing without artifacts", () => {
    const build = buildPlayerBattleStats({ character, star: 3, level: 1, awakeningIndex: 0 });
    assert.deepEqual(build.finalStats, build.baseStats);
    assert.equal(computeArtifactDamageMultiplier(unit({}), unit({}), 1), 1);
    assert.equal(computeArtifactHealMultiplier(unit({})), 1);
    assert.deepEqual(readBattleArtifactEffects({ damageDealt: "x", bossDamage: -1 }), readBattleArtifactEffects(null));
  });

  it("stacks the damage bonuses that apply and caps the reduction at half", () => {
    const attacker = unit({ damageDealt: 0.1, advantageDamage: 0.2, bossDamage: 0.3 });
    const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
    near(computeArtifactDamageMultiplier(attacker, unit({}), 0), 1.1);
    near(computeArtifactDamageMultiplier(attacker, unit({}), 1), 1.3);
    near(computeArtifactDamageMultiplier(attacker, unit({}, { isBoss: true }), 1), 1.6);
    near(computeArtifactDamageMultiplier(attacker, unit({ damageReduction: 0.1 }), -1), 0.99);
    near(computeArtifactDamageMultiplier(unit({}), unit({ damageReduction: 0.9 }), 0), 0.5);
  });

  it("uses the HP scaling basis only when it is set", () => {
    assert.equal(hpScalingBasisOf({ maxHp: 1000 }), 1000);
    assert.equal(hpScalingBasisOf({ maxHp: 1000, hpScalingBasis: 0 }), 1000);
    assert.equal(hpScalingBasisOf({ maxHp: 5_000_000, hpScalingBasis: 900 }), 900);
  });
});
