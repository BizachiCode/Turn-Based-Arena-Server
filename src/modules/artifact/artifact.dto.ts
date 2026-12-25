// Wire shapes of the `artifact` room (docs/PROTOCOL.md "artifact").

import type { ArtifactEffect, ArtifactMainStat, ArtifactSlot } from "../../config/ArtifactCatalog.js";
import type { WalletSnapshot } from "../../shared/kernel/types.js";

/** One effect line: whole percents, `rolls` = 1 + improvements. */
export type ArtifactLineDto = { effect: ArtifactEffect; value: number; rolls: number };

export type ArtifactDto = {
  uid: string;
  slot: ArtifactSlot;
  /** Element id (Element slot) or character role (Role slot) of the monsters that can wear it. */
  affinity: string;
  /** 1 = Normal .. 5 = Legendary. */
  quality: number;
  level: number;
  mainStatType: ArtifactMainStat;
  mainStatValue: number;
  lines: ArtifactLineDto[];
  origin: string | null;
  locked: boolean;
  equippedToUid: string | null;
};

export type ArtifactUpgradeResultDto = {
  artifact: ArtifactDto;
  /** Levels gained by the call. */
  levels: number;
  currencyId: string;
  spent: number;
  wallet: WalletSnapshot;
};

export type ArtifactSellResultDto = {
  removedUids: string[];
  currencyId: string;
  gained: number;
  wallet: WalletSnapshot;
};
