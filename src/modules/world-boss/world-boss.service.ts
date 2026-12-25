// World Boss use cases: the running event, the ranking and the event rewards.
//
// Rewards are settled lazily: `world_boss/state` first settles the player's ended events, and the sweep job
// (`WorldBossJob`) settles the players who don't come back. A player is settled at most once per event: the row is
// locked and marked in the transaction that writes the mail, whose receipt key is `world_boss:<event>`.

import type { ShopPackPayload } from "../../config/ShopCatalog.js";
import { emptyPayload } from "../../config/ShopCatalog.js";
import type { WorldBoss, WorldBossConfig } from "../../config/WorldBossCatalog.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ErrorCode } from "../../shared/errors/error-codes.js";
import type { AuditLog } from "../../shared/kernel/audit.js";
import type { Clock } from "../../shared/kernel/clock.js";
import { gameDayKey, nextGameDay } from "../../shared/kernel/daily-reset.js";
import type { DbSession, UnitOfWork } from "../../shared/kernel/unit-of-work.js";
import { createLogger } from "../../shared/logger.js";
import type { MailDraft, MailSendOptions } from "../mail/mail.service.js";
import { hasRewards } from "../rewards/reward-granter.js";
import { bossOfEvent, isWorldBossOpen, mergeBundles, rankTierFor, worldBossWindowAt, type WorldBossWindow } from "./world-boss.domain.js";
import type { WorldBossRankingDto, WorldBossStateDto } from "./world-boss.dto.js";
import type { WorldBossEventRecord, WorldBossPlayerRecord, WorldBossRepository } from "./world-boss.ports.js";

const logger = createLogger("WorldBossService");

/** Event reward mail (translation keys; `{0}` boss name, `{1}` rank, `{2}` total damage). */
export const WORLD_BOSS_MAIL = {
  sender: "World Boss",
  titleKey: "text_mail_world_boss_title",
  bodyKey: "text_mail_world_boss_body",
  defeatedBodyKey: "text_mail_world_boss_body_defeated",
  title: "World Boss rewards: {0}",
  body: "The event of {0} has ended. You finished in place {1} with {2} total damage. Here are your rewards!",
  defeatedBody: "{0} was defeated! You finished in place {1} with {2} total damage. Your rewards include the defeat bonus.",
} as const;

export const worldBossReceiptKey = (eventNumber: number) => `world_boss:${eventNumber}`;

/** Fills `{0}`, `{1}`... of the English fallback texts. */
export function fillTemplate(text: string, params: Array<string | number>): string {
  return params.reduce<string>((filled, value, index) => filled.replace(`{${index}}`, String(value)), text);
}

/** Mailbox used for the rewards (implemented by `MailService`). */
export interface WorldBossMailer {
  sendInSession(session: DbSession, userId: string, draft: MailDraft, options?: MailSendOptions): Promise<boolean>;
  notify(userIds: string[]): Promise<void>;
}

export type WorldBossServiceDeps = {
  repo: WorldBossRepository;
  uow: UnitOfWork;
  clock: Clock;
  audit: AuditLog;
  config: () => WorldBossConfig;
  /** Element of a character (null = unknown character). */
  characterElement: (characterId: string) => string | null;
  mail: WorldBossMailer;
};

/** The event a request works with: its window, its boss and the stored shared state. */
export type CurrentWorldBoss = { window: WorldBossWindow; boss: WorldBoss; event: WorldBossEventRecord };

export class WorldBossService {
  constructor(private readonly deps: WorldBossServiceDeps) {}

  /** The event of the running cycle (created by the first request that needs it). Throws while the feature is off. */
  async current(): Promise<CurrentWorldBoss> {
    const config = this.deps.config();
    if (!config.enabled) throw new AppError(ErrorCode.WORLD_BOSS_DISABLED);
    const window = worldBossWindowAt(config, this.deps.clock.nowMs());
    const planned = bossOfEvent(config, window.number);
    const event = await this.deps.repo.ensureEvent({
      eventNumber: window.number,
      bossId: planned.id,
      maxHp: planned.maxHp,
      settlesAt: new Date(window.settlesAt),
    });
    // The boss stays the one the event started with, even when the exported list changes meanwhile.
    return { window, boss: this.bossOf(config, event), event };
  }

  async getState(userId: string): Promise<WorldBossStateDto> {
    const { clock, repo } = this.deps;
    const { window, boss, event } = await this.current();
    await this.settlePlayer(userId);

    const config = this.deps.config();
    const player = await repo.findPlayer(window.number, userId);
    const nowMs = clock.nowMs();
    return {
      enabled: true,
      event: {
        number: window.number,
        bossId: boss.id,
        name: boss.name,
        characterId: boss.characterId,
        element: this.deps.characterElement(boss.characterId),
        star: boss.star,
        level: boss.level,
        awakeningIndex: boss.awakeningIndex,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        nextStartsAt: window.nextStartsAt,
        serverTime: nowMs,
        open: isWorldBossOpen(window, nowMs),
        maxHp: event.maxHp,
        hp: event.hp,
        defeated: event.defeatedAt !== null,
        participants: event.participants,
      },
      me: {
        totalDamage: player?.totalDamage ?? 0,
        bestDamage: player?.bestDamage ?? 0,
        attacks: player?.attacks ?? 0,
        rank: player && player.attacks > 0 ? await repo.rankOf(window.number, userId) : null,
        attemptsLeft: Math.max(0, config.attemptsPerDay - this.attacksToday(player)),
        attemptsPerDay: config.attemptsPerDay,
        attemptsResetAt: nextGameDay(clock.now(), config.resetHourUtc).getTime(),
      },
      formation: { frontSlots: config.frontSlots, backSlots: config.backSlots },
      turnLimit: config.turnLimit,
      damageTiers: config.damageTiers,
      rankTiers: config.rankTiers,
      defeatRewards: config.defeatRewards,
    };
  }

  async getRanking(userId: string): Promise<WorldBossRankingDto> {
    const { repo } = this.deps;
    const { window, event } = await this.current();
    const [rows, player] = await Promise.all([
      repo.top(window.number, this.deps.config().rankingSize),
      repo.findPlayer(window.number, userId),
    ]);
    const rank = player && player.attacks > 0 ? await repo.rankOf(window.number, userId) : null;
    return {
      eventNumber: window.number,
      participants: event.participants,
      entries: rows.map((row, index) => ({
        rank: index + 1,
        name: row.name,
        iconId: row.iconId,
        level: row.level,
        damage: row.damage,
        isMe: row.userId === userId,
      })),
      me: rank !== null && player ? { rank, damage: player.totalDamage } : null,
    };
  }

  /** Attacks already used on the current game day. */
  attacksToday(player: WorldBossPlayerRecord | null): number {
    return player && player.dayKey === this.dayKey() ? player.attacksToday : 0;
  }

  dayKey(): string {
    return gameDayKey(this.deps.clock.now(), this.deps.config().resetHourUtc);
  }

  /** Sends the rewards of the ended events of one player (no-op when there are none). */
  async settlePlayer(userId: string): Promise<void> {
    const pending = await this.deps.repo.listUnsettled(this.deps.clock.now(), 10, userId);
    for (const entry of pending) await this.settle(entry.eventNumber, entry.userId);
  }

  /** Sweep (job): settles every player of the ended events, `batchSize` at a time. Returns how many were settled. */
  async settleEndedEvents(batchSize = 200, maxBatches = 50): Promise<number> {
    let settled = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const pending = await this.deps.repo.listUnsettled(this.deps.clock.now(), batchSize);
      let progressed = 0;
      for (const entry of pending) {
        try {
          await this.settle(entry.eventNumber, entry.userId);
          progressed += 1;
        } catch (error) {
          logger.warn(`settling event ${entry.eventNumber} failed for ${entry.userId}:`, (error as Error)?.message ?? error);
        }
      }
      settled += progressed;
      // Done, or only failures left (they are retried by the next run).
      if (pending.length < batchSize || progressed === 0) break;
    }
    return settled;
  }

  private async settle(eventNumber: number, userId: string): Promise<void> {
    const { audit, mail, repo, uow } = this.deps;
    const config = this.deps.config();
    const mailed = await uow.transaction(async (session) => {
      const player = await repo.lockPlayer(eventNumber, userId, session);
      const event = await repo.findEvent(eventNumber, session);
      if (player.settled || !event) return false;
      await repo.markSettled(eventNumber, userId, session);
      // The row exists from the first attack on; it only scores when a battle finished in time.
      const rank = player.attacks > 0 ? await repo.rankOf(eventNumber, userId, session) : null;
      if (rank === null) return false;

      const defeated = event.defeatedAt !== null;
      const tier = rankTierFor(config.rankTiers, rank, event.participants);
      const attachments: ShopPackPayload = mergeBundles(tier?.rewards ?? emptyPayload(), defeated ? config.defeatRewards : emptyPayload());
      const params = [this.bossOf(config, event).name, rank, player.totalDamage];
      const sent = await mail.sendInSession(session, userId, {
        category: "reward",
        sender: WORLD_BOSS_MAIL.sender,
        titleKey: WORLD_BOSS_MAIL.titleKey,
        bodyKey: defeated ? WORLD_BOSS_MAIL.defeatedBodyKey : WORLD_BOSS_MAIL.bodyKey,
        title: fillTemplate(WORLD_BOSS_MAIL.title, params),
        body: fillTemplate(defeated ? WORLD_BOSS_MAIL.defeatedBody : WORLD_BOSS_MAIL.body, params),
        params,
        attachments: hasRewards(attachments) ? attachments : null,
      }, { receiptKey: worldBossReceiptKey(eventNumber) });
      await audit.record({
        userId,
        kind: "WORLD_BOSS_EVENT",
        meta: { eventNumber, bossId: event.bossId, rank, participants: event.participants, damage: player.totalDamage, tierId: tier?.id ?? null, defeated },
      }, session);
      return sent;
    });
    if (mailed) await mail.notify([userId]);
  }

  private bossOf(config: WorldBossConfig, event: WorldBossEventRecord): WorldBoss {
    return config.bosses.find((boss) => boss.id === event.bossId) ?? bossOfEvent(config, event.eventNumber);
  }
}

