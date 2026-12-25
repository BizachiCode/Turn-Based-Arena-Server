// Wire shapes of the `world_boss` room and of the result of a World Boss battle (docs/PROTOCOL.md "world_boss").

import type { ShopPackPayload } from "../../config/ShopCatalog.js";
import type { WalletSnapshot } from "../../shared/kernel/types.js";
import type { ShopGrantsDto } from "../shop/shop.dto.js";

/** Times in unix ms. */
export type WorldBossEventDto = {
  number: number;
  bossId: string;
  name: string;
  characterId: string;
  element: string | null;
  star: number;
  level: number;
  awakeningIndex: number;
  startsAt: number;
  endsAt: number;
  nextStartsAt: number;
  serverTime: number;
  /** False during the break between two events. */
  open: boolean;
  maxHp: number;
  hp: number;
  defeated: boolean;
  participants: number;
};

export type WorldBossStandingDto = {
  totalDamage: number;
  bestDamage: number;
  attacks: number;
  /** Null until the first attack of the event. */
  rank: number | null;
  attemptsLeft: number;
  attemptsPerDay: number;
  /** Unix ms. */
  attemptsResetAt: number;
};

export type WorldBossStateDto = {
  enabled: boolean;
  event: WorldBossEventDto;
  me: WorldBossStandingDto;
  formation: { frontSlots: number; backSlots: number };
  turnLimit: number;
  damageTiers: Array<{ id: string; name: string; minDamage: number; rewards: ShopPackPayload }>;
  rankTiers: Array<{ id: string; maxRank: number; maxPercent: number; rewards: ShopPackPayload }>;
  defeatRewards: ShopPackPayload;
};

export type WorldBossRankingRowDto = { rank: number; name: string; iconId: string | null; level: number; damage: number; isMe: boolean };

export type WorldBossRankingDto = {
  eventNumber: number;
  participants: number;
  entries: WorldBossRankingRowDto[];
  me: { rank: number; damage: number } | null;
};

/** `result` attached to the final frame of a World Boss battle. */
export type WorldBossResultDto = {
  /** Always false unless the boss' whole HP was removed in one attack. */
  victory: boolean;
  worldBoss: {
    eventNumber: number;
    damage: number;
    tierId: string;
    tierName: string;
    /** False when the battle ended after the event was closed: the attack reward is granted, the damage is not ranked. */
    counted: boolean;
    totalDamage: number;
    bestDamage: number;
    newBest: boolean;
    rank: number | null;
    hp: number;
    maxHp: number;
    defeated: boolean;
  };
  grants: ShopGrantsDto;
  /** True when an inventory was full and the rewards went to the mailbox (`grants` is empty). */
  mailed: boolean;
  wallet: WalletSnapshot;
};
