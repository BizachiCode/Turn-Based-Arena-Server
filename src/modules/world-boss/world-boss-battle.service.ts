// World Boss battles: start (spends one attempt of the day in the transaction that records the battle) and settlement
// (damage to the shared HP, ranking score and the reward of the attack, exactly once per battle id).

import { AppError } from "../../shared/errors/app-error.js";
import { ErrorCode } from "../../shared/errors/error-codes.js";
import type { AuditLog } from "../../shared/kernel/audit.js";
import type { Clock } from "../../shared/kernel/clock.js";
import type { DbSession, UnitOfWork } from "../../shared/kernel/unit-of-work.js";
import type { WorldBossConfig, WorldBossDamageTier } from "../../config/WorldBossCatalog.js";
import { asAppError } from "../arena/arena.service.js";
import { BattleSessionAdapter } from "../battle-pve/battle-session.adapter.js";
import type { BattlePveSessionStepResult } from "../battle-pve/BattlePveSession.js";
import type { WalletLedger } from "../economy/wallet-ledger.js";
import { emptyGrants, hasRewards, type RewardGranter } from "../rewards/reward-granter.js";
import type { RosterCache } from "../roster/roster.cache.js";
import type { RuneCache } from "../rune/rune.cache.js";
import type { ShopGrantsDto } from "../shop/shop.dto.js";
import { WORLD_BOSS_UNIT_ID, type WorldBossSessionFactory } from "./world-boss-session.factory.js";
import { damageTierFor, isWorldBossOpen } from "./world-boss.domain.js";
import type { WorldBossResultDto } from "./world-boss.dto.js";
import type { WorldBossRepository } from "./world-boss.ports.js";
import { fillTemplate, type WorldBossMailer, type WorldBossService } from "./world-boss.service.js";

export type StartWorldBossBattleInput = { uidsInSlots: string[]; leaderSlotIndex: number; requestId?: string | null };

/** Mail that carries the reward of an attack when an inventory is full (`{0}` grade, `{1}` damage). */
export const WORLD_BOSS_OVERFLOW_MAIL = {
  titleKey: "text_mail_world_boss_overflow_title",
  bodyKey: "text_mail_world_boss_overflow_body",
  title: "World Boss attack rewards",
  body: "Your inventory was full, so the rewards of your attack (grade {0}, {1} damage) are attached here.",
} as const;

const INVENTORY_FULL = new Set<string>([ErrorCode.ARTIFACT_CAPACITY_FULL, ErrorCode.RUNE_CAPACITY_FULL, ErrorCode.ROSTER_FULL]);

export type WorldBossBattleServiceDeps = {
  worldBoss: WorldBossService;
  repo: WorldBossRepository;
  sessions: WorldBossSessionFactory;
  rewards: RewardGranter;
  ledger: WalletLedger;
  mail: WorldBossMailer;
  rosterCache: RosterCache;
  runeCache: RuneCache;
  uow: UnitOfWork;
  clock: Clock;
  audit: AuditLog;
  config: () => WorldBossConfig;
};

/** Score of a battle: HP the boss lost since the start (0 without a frame). */
export function worldBossDamage(step: BattlePveSessionStepResult | null): number {
  const boss = step?.state?.units?.[WORLD_BOSS_UNIT_ID];
  const startHp = Number(step?.state?.metadata?.worldBossHp ?? 0);
  if (!boss || !(startHp > 0)) return 0;
  return Math.max(0, Math.min(startHp, Math.round(startHp - Math.max(0, boss.currentHp))));
}

export class WorldBossBattleService {
  constructor(private readonly deps: WorldBossBattleServiceDeps) {}

  /** Builds the battle, then spends one attempt. The attempt is not given back when the player leaves. */
  async startBattle(userId: string, input: StartWorldBossBattleInput): Promise<BattleSessionAdapter> {
    const { clock, repo, sessions, uow, worldBoss } = this.deps;
    const config = this.deps.config();
    const { window, boss, event } = await worldBoss.current();
    if (!isWorldBossOpen(window, clock.nowMs())) throw new AppError(ErrorCode.WORLD_BOSS_CLOSED);
    if (worldBoss.attacksToday(await repo.findPlayer(window.number, userId)) >= config.attemptsPerDay) {
      throw new AppError(ErrorCode.WORLD_BOSS_NO_ATTEMPTS);
    }

    let session;
    try {
      session = await sessions.create({
        userId,
        uidsInSlots: input.uidsInSlots,
        leaderSlotIndex: input.leaderSlotIndex,
        eventNumber: window.number,
        boss: { ...boss, maxHp: event.maxHp },
        config,
        requestId: input.requestId,
      });
    } catch (error) {
      throw asAppError(error);
    }

    await uow.transaction(async (tx) => {
      const player = await repo.lockPlayer(window.number, userId, tx);
      const used = worldBoss.attacksToday(player);
      if (used >= config.attemptsPerDay) throw new AppError(ErrorCode.WORLD_BOSS_NO_ATTEMPTS);
      await repo.saveAttempts(window.number, userId, worldBoss.dayKey(), used + 1, tx);
      await repo.insertBattle({ battleId: session.battleId, userId, eventNumber: window.number }, tx);
    });
    return new BattleSessionAdapter(session, "world_boss");
  }

  /**
   * Settles a finished (or abandoned) battle with the damage dealt so far; a second call returns the stored result.
   * When an inventory is full the attack reward goes to the mailbox instead of failing the settlement.
   */
  async settle(userId: string, battleId: string, step: BattlePveSessionStepResult | null): Promise<WorldBossResultDto> {
    const damage = worldBossDamage(step);
    const victory = step?.finished === true && step.victory === true;
    try {
      return await this.settleOnce(userId, battleId, damage, victory, false);
    } catch (error) {
      if (!(error instanceof AppError) || !INVENTORY_FULL.has(error.errorCode)) throw error;
      return this.settleOnce(userId, battleId, damage, victory, true);
    }
  }

  private async settleOnce(userId: string, battleId: string, damage: number, victory: boolean, byMail: boolean): Promise<WorldBossResultDto> {
    const { audit, clock, ledger, repo, uow } = this.deps;
    const config = this.deps.config();
    const { value, settledNow } = await uow.transaction(async (tx) => {
      const battle = await repo.lockBattle(battleId, userId, tx);
      if (!battle) throw new AppError(ErrorCode.BATTLE_NOT_STARTED);
      if (battle.result) return { value: battle.result as WorldBossResultDto, settledNow: false };

      const now = clock.now();
      const player = await repo.lockPlayer(battle.eventNumber, userId, tx);
      const stored = await repo.findEvent(battle.eventNumber, tx);
      // A battle that ends after the rewards of the event are due no longer changes the ranking.
      const counted = !player.settled && !!stored && now.getTime() < stored.settlesAt.getTime();
      const newBest = counted && damage > player.bestDamage;
      const totals = {
        totalDamage: player.totalDamage + (counted ? damage : 0),
        bestDamage: newBest ? damage : player.bestDamage,
        attacks: player.attacks + (counted ? 1 : 0),
      };
      if (counted) await repo.saveDamage(battle.eventNumber, userId, totals, now, tx);

      const tier = damageTierFor(config.damageTiers, damage);
      const grants = await this.grantAttackReward(tx, userId, tier, damage, byMail);
      // The shared row last: every attack of the server waits for this lock.
      const event = counted ? await repo.applyDamage(battle.eventNumber, damage, player.attacks === 0, now, tx) : stored;

      const result: WorldBossResultDto = {
        victory,
        worldBoss: {
          eventNumber: battle.eventNumber,
          damage,
          tierId: tier.id,
          tierName: tier.name,
          counted,
          totalDamage: totals.totalDamage,
          bestDamage: totals.bestDamage,
          newBest,
          rank: totals.attacks > 0 ? await repo.rankOf(battle.eventNumber, userId, tx) : null,
          hp: event?.hp ?? 0,
          maxHp: event?.maxHp ?? 0,
          defeated: !!event?.defeatedAt,
        },
        grants,
        mailed: byMail && hasRewards(tier.rewards),
        wallet: await ledger.snapshot(userId, tx),
      };
      await repo.finishBattle(battleId, damage, result, now, tx);
      await audit.record({
        userId,
        kind: "WORLD_BOSS_ATTACK",
        meta: { battleId, eventNumber: battle.eventNumber, damage, counted, tierId: tier.id, currencies: grants.currencies, artifacts: grants.artifacts.length, mailed: result.mailed },
      }, tx);
      return { value: result, settledNow: true };
    });

    if (settledNow) {
      if (value.grants.characters.length > 0) await this.deps.rosterCache.invalidate(userId);
      if (value.grants.runes.length > 0) await this.deps.runeCache.invalidate(userId);
      if (value.mailed) await this.deps.mail.notify([userId]);
    }
    return value;
  }

  private async grantAttackReward(tx: DbSession, userId: string, tier: WorldBossDamageTier, damage: number, byMail: boolean): Promise<ShopGrantsDto> {
    if (!hasRewards(tier.rewards)) return emptyGrants();
    if (!byMail) return this.deps.rewards.grant(tx, userId, tier.rewards, { runeOrigin: "world_boss" });

    const params = [tier.name, damage];
    await this.deps.mail.sendInSession(tx, userId, {
      category: "reward",
      sender: "World Boss",
      titleKey: WORLD_BOSS_OVERFLOW_MAIL.titleKey,
      bodyKey: WORLD_BOSS_OVERFLOW_MAIL.bodyKey,
      title: WORLD_BOSS_OVERFLOW_MAIL.title,
      body: fillTemplate(WORLD_BOSS_OVERFLOW_MAIL.body, params),
      params,
      attachments: tier.rewards,
    });
    return emptyGrants();
  }
}
