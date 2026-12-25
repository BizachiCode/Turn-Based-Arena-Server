import { z } from "zod";
import { ARTIFACT_SLOTS } from "../../config/ArtifactCatalog.js";
import { RequestIdSchema } from "../../shared/kernel/idempotency.js";
import { id, strictPayload } from "../../shared/validation.js";

const uid = id();

/** Artifacts sold by one request. */
export const MAX_ARTIFACT_SALE = 50;

export const ArtifactListSchema = strictPayload({});
export const ArtifactEquipSchema = strictPayload({ artifactUid: uid, characterUid: uid });
export const ArtifactUnequipSchema = strictPayload({ characterUid: uid, slot: z.enum(ARTIFACT_SLOTS) });
export const ArtifactUpgradeSchema = strictPayload({
  artifactUid: uid,
  /** Levels to buy at once (stops at the maximum level). */
  levels: z.number().int().min(1).max(30).default(1),
  requestId: RequestIdSchema,
});
export const ArtifactSellSchema = strictPayload({
  artifactUids: z.array(uid).min(1).max(MAX_ARTIFACT_SALE),
  requestId: RequestIdSchema,
});
export const ArtifactLockSchema = strictPayload({ artifactUid: uid, locked: z.boolean() });
