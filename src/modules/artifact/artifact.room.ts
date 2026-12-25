// Thin transport for artifacts: validation + routing to ArtifactService.

import { Schema } from "@colyseus/schema";
import { ErrorCode } from "../../shared/errors/error-codes.js";
import { AuthenticatedRoom } from "../../shared/rooms/authenticated-room.js";
import type { RateLimiter } from "../../shared/security/rate-limiter.js";
import type { ArtifactService } from "./artifact.service.js";
import {
  ArtifactEquipSchema,
  ArtifactListSchema,
  ArtifactLockSchema,
  ArtifactSellSchema,
  ArtifactUnequipSchema,
  ArtifactUpgradeSchema,
} from "./artifact.validation.js";

export class ArtifactState extends Schema {}

export type ArtifactRoomDeps = {
  artifacts: ArtifactService;
  queryLimiter: RateLimiter;
  mutationLimiter: RateLimiter;
};

export class ArtifactRoom extends AuthenticatedRoom<ArtifactState, ArtifactRoomDeps> {
  state = new ArtifactState();

  onCreate(): void {
    const { artifacts, queryLimiter, mutationLimiter } = this.deps;
    const invalidPayloadError = ErrorCode.ARTIFACT_INVALID_PAYLOAD;

    this.handleAuthenticatedRequest("artifacts/list", {
      schema: ArtifactListSchema,
      invalidPayloadError,
      rateLimit: queryLimiter,
      handle: async ({ userId }) => ({ ok: true, ...(await artifacts.list(userId)) }),
    });

    this.handleAuthenticatedRequest("artifacts/equip", {
      schema: ArtifactEquipSchema,
      invalidPayloadError,
      rateLimit: mutationLimiter,
      handle: async ({ userId }, dto) => ({ ok: true, artifact: await artifacts.equip(userId, dto.artifactUid, dto.characterUid) }),
    });

    this.handleAuthenticatedRequest("artifacts/unequip", {
      schema: ArtifactUnequipSchema,
      invalidPayloadError,
      rateLimit: mutationLimiter,
      handle: async ({ userId }, dto) => {
        await artifacts.unequip(userId, dto.characterUid, dto.slot);
        return { ok: true, characterUid: dto.characterUid, slot: dto.slot };
      },
    });

    this.handleAuthenticatedRequest("artifacts/upgrade", {
      schema: ArtifactUpgradeSchema,
      invalidPayloadError,
      rateLimit: mutationLimiter,
      handle: async ({ userId }, dto) => ({ ok: true, ...(await artifacts.upgrade(userId, dto.artifactUid, dto.levels, dto.requestId)) }),
    });

    this.handleAuthenticatedRequest("artifacts/sell", {
      schema: ArtifactSellSchema,
      invalidPayloadError,
      rateLimit: mutationLimiter,
      handle: async ({ userId }, dto) => ({ ok: true, ...(await artifacts.sell(userId, dto.artifactUids, dto.requestId)) }),
    });

    this.handleAuthenticatedRequest("artifacts/lock", {
      schema: ArtifactLockSchema,
      invalidPayloadError,
      rateLimit: mutationLimiter,
      handle: async ({ userId }, dto) => ({ ok: true, ...(await artifacts.setLock(userId, dto.artifactUid, dto.locked)) }),
    });
  }
}
