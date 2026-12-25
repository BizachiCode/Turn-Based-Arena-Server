// World Boss sweep: mails the rewards of ended events to the players who don't open the World Boss again. Players who
// come back are settled lazily anyway.

import { createLogger } from "../../shared/logger.js";

const logger = createLogger("WorldBossJob");
const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;

/** Port implemented by `WorldBossService`. */
export interface WorldBossSweeper {
  /** Settles every player of the ended events; returns how many were settled. */
  settleEndedEvents(): Promise<number>;
}

export class WorldBossJob {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly sweeper: WorldBossSweeper) {}

  /** Runs every `intervalMs` (default 10 minutes): an event is settled within one interval after its settle delay. */
  schedule(intervalMs = DEFAULT_INTERVAL_MS): void {
    this.stop();
    this.timer = setInterval(() => void this.runSafely(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runSafely(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const settled = await this.sweeper.settleEndedEvents();
      if (settled > 0) logger.info(`world boss sweep: ${settled} player(s) settled`);
      return settled;
    } catch (error) {
      logger.error("run failed:", error);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
