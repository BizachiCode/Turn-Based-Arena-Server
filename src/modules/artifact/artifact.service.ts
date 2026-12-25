// Artifact use cases: list, grant (rewards), equip, unequip, upgrade, sell and lock. Rules: docs/ARTIFACTS.md.

import { ulid } from "ulid";

import { ARTIFACT_SLOTS, type ArtifactConfig, type ArtifactSlot } from "../../config/ArtifactCatalog.js";
import { AppError } from "../../shared/errors/app-error.js";
import { ErrorCode } from "../../shared/errors/error-codes.js";
import type { AuditLog } from "../../shared/kernel/audit.js";
import type { Idempotency } from "../../shared/kernel/idempotency.js";
import type { DbSession, UnitOfWork } from "../../shared/kernel/unit-of-work.js";
import type { WalletLedger } from "../economy/wallet-ledger.js";
import type { ArtifactDto, ArtifactSellResultDto, ArtifactUpgradeResultDto } from "./artifact.dto.js";
import { artifactAffinities, artifactSellPrice, artifactUpgradeCost, type ArtifactGenerator } from "./artifact.generator.js";
import { toArtifactDto } from "./artifact.mapper.js";
import type { ArtifactRepository, ArtifactSpec, ArtifactWearerLookup } from "./artifact.ports.js";

export type ArtifactServiceDeps = {
  artifacts: ArtifactRepository;
  generator: ArtifactGenerator;
  config: () => ArtifactConfig;
  /** Element and role of a character (what it can wear). */
  wearer: ArtifactWearerLookup;
  ledger: WalletLedger;
  uow: UnitOfWork;
  idempotency: Idempotency;
  audit: AuditLog;
};

const isArtifactSlot = (slot: string): slot is ArtifactSlot => (ARTIFACT_SLOTS as readonly string[]).includes(slot);

export type GrantArtifactsOptions = {
  /** What to do when the inventory is full: fail the whole operation or skip the extra artifacts. */
  whenFull: "throw" | "skip";
};

export class ArtifactService {
  constructor(private readonly deps: ArtifactServiceDeps) {}

  /** Everything the player owns, oldest first, plus the inventory capacity. */
  async list(userId: string): Promise<{ items: ArtifactDto[]; capacity: number }> {
    return { items: (await this.deps.artifacts.list(userId)).map(toArtifactDto), capacity: this.deps.config().capacity };
  }

  /** Artifacts worn by the given monsters (battle stat building); none while the feature is disabled. */
  async listEquippedOn(userId: string, characterUids: string[]): Promise<ArtifactDto[]> {
    if (!this.deps.config().enabled) return [];
    return (await this.deps.artifacts.listEquippedOn(userId, characterUids)).map(toArtifactDto);
  }

  /** True when a reward entry names a slot and an affinity this server knows (unset fields are rolled). */
  canGrant(spec: ArtifactSpec): boolean {
    if (!spec.affinity) return !spec.slot || isArtifactSlot(spec.slot);
    return !!spec.slot && isArtifactSlot(spec.slot) && artifactAffinities(this.deps.config(), spec.slot).includes(spec.affinity);
  }

  /** Creates artifacts inside the caller's transaction (rewards, shop, world boss). */
  async grant(session: DbSession, userId: string, specs: ArtifactSpec[], options: GrantArtifactsOptions): Promise<ArtifactDto[]> {
    if (specs.length === 0) return [];
    const free = Math.max(0, this.deps.config().capacity - await this.deps.artifacts.lockInventory(userId, session));
    if (free < specs.length && options.whenFull === "throw") throw new AppError(ErrorCode.ARTIFACT_CAPACITY_FULL);

    const granted: ArtifactDto[] = [];
    for (const spec of specs.slice(0, free)) {
      const artifact = this.deps.generator.generate(spec, ulid());
      await this.deps.artifacts.insert(userId, artifact, session);
      granted.push(toArtifactDto(artifact));
    }
    return granted;
  }

  /** Puts the artifact on a monster of its affinity; the one worn in the slot goes back to the inventory. */
  async equip(userId: string, artifactUid: string, characterUid: string): Promise<ArtifactDto> {
    this.requireEnabled();
    const { artifacts, uow, wearer } = this.deps;
    return uow.transaction(async (session) => {
      const characterId = await artifacts.lockCharacterId(userId, characterUid, session);
      if (!characterId) throw new AppError(ErrorCode.ROSTER_CHARACTER_NOT_FOUND);
      const [artifact] = await artifacts.lockByUids(userId, [artifactUid], session);
      if (!artifact) throw new AppError(ErrorCode.ARTIFACT_NOT_FOUND);

      const character = wearer(characterId);
      const affinity = artifact.slot === "Element" ? character?.element : character?.role;
      if (!affinity || affinity !== artifact.affinity) throw new AppError(ErrorCode.ARTIFACT_WRONG_AFFINITY);

      await artifacts.clearSlot(userId, characterUid, artifact.slot, session);
      await artifacts.setEquipped(userId, artifactUid, characterUid, session);
      return toArtifactDto({ ...artifact, equippedToUid: characterUid });
    });
  }

  async unequip(userId: string, characterUid: string, slot: ArtifactSlot): Promise<void> {
    const { artifacts, uow } = this.deps;
    await uow.transaction(async (session) => {
      if (!(await artifacts.lockCharacterId(userId, characterUid, session))) throw new AppError(ErrorCode.ROSTER_CHARACTER_NOT_FOUND);
      await artifacts.clearSlot(userId, characterUid, slot, session);
    });
  }

  /** Buys up to `levels` levels at once (never past the maximum); every level is paid, upgrades never fail. */
  async upgrade(userId: string, artifactUid: string, levels: number, requestId?: string): Promise<ArtifactUpgradeResultDto> {
    this.requireEnabled();
    const { artifacts, config, generator, idempotency, ledger } = this.deps;
    const { value } = await idempotency.run<ArtifactUpgradeResultDto>(userId, requestId, "artifact_upgrade", async (session) => {
      const rules = config();
      const [artifact] = await artifacts.lockByUids(userId, [artifactUid], session);
      if (!artifact) throw new AppError(ErrorCode.ARTIFACT_NOT_FOUND);
      if (artifact.level >= rules.maxLevel) throw new AppError(ErrorCode.ARTIFACT_AT_MAX_LEVEL);

      const target = Math.min(rules.maxLevel, artifact.level + levels);
      let spent = 0;
      for (let level = artifact.level; level < target; level += 1) spent += artifactUpgradeCost(rules, level);
      if (spent > 0) await ledger.debit(session, userId, [{ currencyId: rules.upgradeCurrencyId, amount: spent }]);

      const progress = generator.upgrade(artifact, target - artifact.level);
      await artifacts.updateProgress(userId, artifactUid, progress, session);
      return {
        artifact: toArtifactDto({ ...artifact, ...progress }),
        levels: progress.level - artifact.level,
        currencyId: rules.upgradeCurrencyId,
        spent,
        wallet: await ledger.snapshot(userId, session),
      };
    });
    return value;
  }

  /** Sells unlocked, unequipped artifacts; all or nothing. */
  async sell(userId: string, artifactUids: string[], requestId?: string): Promise<ArtifactSellResultDto> {
    const { artifacts, audit, config, idempotency, ledger } = this.deps;
    const uids = [...new Set(artifactUids)];
    const { value } = await idempotency.run<ArtifactSellResultDto>(userId, requestId, "artifact_sell", async (session) => {
      const rules = config();
      const owned = await artifacts.lockByUids(userId, uids, session);
      if (owned.length !== uids.length) throw new AppError(ErrorCode.ARTIFACT_NOT_FOUND);
      if (owned.some((artifact) => artifact.locked)) throw new AppError(ErrorCode.ARTIFACT_LOCKED);
      if (owned.some((artifact) => artifact.equippedToUid)) throw new AppError(ErrorCode.ARTIFACT_EQUIPPED);

      const gained = owned.reduce((total, artifact) => total + artifactSellPrice(rules, artifact), 0);
      if (gained > 0) await ledger.credit(session, userId, [{ currencyId: rules.sell.currencyId, amount: gained }]);
      await artifacts.delete(userId, uids, session);
      await audit.record({
        userId,
        kind: "ARTIFACT_SELL",
        meta: { artifacts: owned.map(({ uid, slot, affinity, quality, level }) => ({ uid, slot, affinity, quality, level })), gained },
      }, session);
      return { removedUids: uids, currencyId: rules.sell.currencyId, gained, wallet: await ledger.snapshot(userId, session) };
    });
    return value;
  }

  /** Locks / unlocks an artifact (idempotent). A locked artifact cannot be sold; it can be equipped and upgraded. */
  async setLock(userId: string, artifactUid: string, locked: boolean): Promise<{ artifactUid: string; locked: boolean }> {
    if (!(await this.deps.artifacts.setLocked(userId, artifactUid, locked))) throw new AppError(ErrorCode.ARTIFACT_NOT_FOUND);
    return { artifactUid, locked };
  }

  private requireEnabled(): void {
    if (!this.deps.config().enabled) throw new AppError(ErrorCode.ARTIFACTS_DISABLED);
  }
}
