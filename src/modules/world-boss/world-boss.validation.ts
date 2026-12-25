import { z } from "zod";
import { strictPayload } from "../../shared/validation.js";

/** Absolute formation bound; the configured slots are checked when the battle is built. */
const MAX_SLOTS = 12;

export const WorldBossStateSchema = strictPayload({});
export const WorldBossRankingSchema = strictPayload({});

/** `battle_start_world_boss` (served by the `battle_pve` room). */
export const WorldBossBattleStartSchema = strictPayload({
  uidsInSlots: z.array(z.string().trim().max(64)).max(MAX_SLOTS).default([]),
  leaderSlotIndex: z.coerce.number().int().min(0).max(MAX_SLOTS - 1),
  requestId: z.string().max(64).optional().default(""),
});
