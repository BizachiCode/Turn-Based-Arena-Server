// Thin transport for the World Boss screen; the battles run in the `battle_pve` room (`battle_start_world_boss`).

import { Schema } from "@colyseus/schema";
import { AuthenticatedRoom } from "../../shared/rooms/authenticated-room.js";
import type { RateLimiter } from "../../shared/security/rate-limiter.js";
import type { WorldBossService } from "./world-boss.service.js";
import { WorldBossRankingSchema, WorldBossStateSchema } from "./world-boss.validation.js";

export class WorldBossRoomState extends Schema {}

export type WorldBossRoomDeps = { worldBoss: WorldBossService; queryLimiter: RateLimiter };

export class WorldBossRoom extends AuthenticatedRoom<WorldBossRoomState, WorldBossRoomDeps> {
  state = new WorldBossRoomState();

  onCreate(): void {
    const { worldBoss, queryLimiter } = this.deps;

    this.handleAuthenticatedRequest("world_boss/state", {
      schema: WorldBossStateSchema,
      rateLimit: queryLimiter,
      handle: async ({ userId }) => ({ ok: true, ...(await worldBoss.getState(userId)) }),
    });

    this.handleAuthenticatedRequest("world_boss/ranking", {
      schema: WorldBossRankingSchema,
      rateLimit: queryLimiter,
      handle: async ({ userId }) => ({ ok: true, ...(await worldBoss.getRanking(userId)) }),
    });
  }
}
