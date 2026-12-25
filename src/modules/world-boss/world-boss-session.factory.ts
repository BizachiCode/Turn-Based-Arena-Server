// Builds a World Boss battle: the player's team goes through the PvE build pipeline (runes, artifacts, leader skill) and
// fights the boss alone until the turn limit or its defeat. The score is the HP the boss lost.

import { ulid } from "ulid";

import { getCharacterById } from "../../config/CharacterCatalog.js";
import { getCombatFormulaCatalog } from "../../config/CombatFormulaCatalog.js";
import type { WorldBoss, WorldBossConfig } from "../../config/WorldBossCatalog.js";
import { createBattleState, createServerBattleEngine, WorldBossBattleRuleset, type CreateBattleUnitInput } from "../battle-core/index.js";
import {
  applySideBonuses,
  BattlePveSessionError,
  buildTeamUnits,
  loadTeamEntries,
  randomBattleSeed,
  resolveLeaderSkill,
  validateFormationSlots,
  type BattlePveSessionSources,
} from "../battle-pve/BattlePveSessionFactory.js";
import { BattlePveSession } from "../battle-pve/BattlePveSession.js";
import { computeCharacterStats } from "../progression/character-stat-calculator.js";

export const WORLD_BOSS_UNIT_ID = "enemy-1";

/** One battle never uses more HP than a client can hold in a 32-bit integer; the shared HP of the event may be larger. */
export const MAX_BATTLE_HP = 2_000_000_000;

export function worldBossBattleHp(boss: Pick<WorldBoss, "maxHp">): number {
  return Math.min(boss.maxHp, MAX_BATTLE_HP);
}

export type CreateWorldBossSessionInput = {
  userId: string;
  uidsInSlots: string[];
  leaderSlotIndex: number;
  eventNumber: number;
  boss: WorldBoss;
  config: WorldBossConfig;
  requestId?: string | null;
  seed?: number;
};

/** The boss as a battle unit: the monster's stats times the configured factors, with the HP of the event (see `MAX_BATTLE_HP`). */
export function buildBossUnit(boss: WorldBoss): CreateBattleUnitInput {
  const character = getCharacterById(boss.characterId);
  if (!character) throw new BattlePveSessionError("CHAR_NOT_FOUND", `World boss character not found: ${boss.characterId}`);
  const computed = computeCharacterStats(character, boss.star, boss.level, boss.awakeningIndex);
  if (!computed.ok) throw new BattlePveSessionError("STAT_COMPUTE_FAILED", `World boss stats failed: ${boss.characterId}`);

  const stats = {
    ...computed.stats,
    hp: worldBossBattleHp(boss),
    atk: Math.max(1, Math.round(computed.stats.atk * boss.attackFactor)),
    def: Math.max(0, Math.round(computed.stats.def * boss.defenseFactor)),
    spd: Math.max(1, computed.stats.spd + boss.speedBonus),
  };
  return {
    unitId: WORLD_BOSS_UNIT_ID,
    sideId: "enemies",
    character,
    star: boss.star,
    level: boss.level,
    awakeningIndex: boss.awakeningIndex,
    statsOverride: stats,
    skillLevels: Object.fromEntries(character.skillIds.map((skillId, index) => [skillId, boss.skillLevels[index] ?? 1])),
    isBoss: true,
    isLeader: false,
    hpScalingBasis: Math.max(1, Math.round(computed.stats.hp * boss.hpScalingFactor)),
    metadata: { waveIndex: 0, row: "Frontline", slotIndex: 0 },
  };
}

export class WorldBossSessionFactory {
  constructor(private readonly sources: BattlePveSessionSources) {}

  async create(input: CreateWorldBossSessionInput): Promise<BattlePveSession> {
    const { boss, config } = input;
    const slots = validateFormationSlots(input.uidsInSlots, input.leaderSlotIndex, config.frontSlots + config.backSlots);
    const rawPlayers = buildTeamUnits(await loadTeamEntries(this.sources, input.userId, slots), {
      sideId: "players",
      unitIdPrefix: "player-",
      leaderSlotIndex: input.leaderSlotIndex,
      frontSlots: config.frontSlots,
    });
    // Leader skills limited to dungeons cover the World Boss too (PvE against a boss).
    const players = applySideBonuses(rawPlayers, rawPlayers, [], "dungeon");
    const playerLeaderSkillId = resolveLeaderSkill(rawPlayers)?.leaderSkill.id ?? null;

    const state = createBattleState({
      battleId: ulid(),
      mode: "world-boss",
      rulesetId: "world-boss-default",
      combatFormula: getCombatFormulaCatalog(),
      units: [...players, buildBossUnit(boss)],
      seed: input.seed ?? randomBattleSeed(),
      turnLimit: config.turnLimit,
      teams: [
        { sideId: "players", isPlayerControlled: true, metadata: { userId: input.userId, leaderSkillId: playerLeaderSkillId } },
        { sideId: "enemies", isPlayerControlled: false, metadata: {} },
      ],
      metadata: {
        worldBoss: true,
        worldBossId: boss.id,
        /** HP the boss starts with: the score is this minus its current HP. */
        worldBossHp: worldBossBattleHp(boss),
        eventNumber: input.eventNumber,
        requestId: input.requestId ?? null,
        playerSideId: "players",
        enemySideId: "enemies",
        currentWaveIndex: 0,
        totalWaves: 1,
        pendingEnemyWaveCount: 0,
        contentMode: "dungeon",
        playerLeaderSkillId,
        enemyWaveLeaderSkillIds: [null],
      },
    });

    return new BattlePveSession({
      state,
      pendingEnemyWaves: [],
      playerSideId: "players",
      enemySideId: "enemies",
      currentWaveIndex: 0,
      totalWaves: 1,
      engine: createServerBattleEngine(new WorldBossBattleRuleset()),
    });
  }
}
