// In-memory World Boss persistence (service tests).

import type {
  WorldBossBattleRecord,
  WorldBossEventRecord,
  WorldBossPlayerRecord,
  WorldBossRankingRow,
  WorldBossRepository,
} from "../../src/modules/world-boss/world-boss.ports";

type StoredPlayer = WorldBossPlayerRecord & { scoredAt: number };
type StoredBattle = WorldBossBattleRecord & { userId: string; damage: number };

export class InMemoryWorldBossRepository implements WorldBossRepository {
  events = new Map<number, WorldBossEventRecord>();
  players = new Map<string, StoredPlayer>();
  battles = new Map<string, StoredBattle>();

  private static key(eventNumber: number, userId: string): string {
    return `${eventNumber}|${userId}`;
  }

  async findEvent(eventNumber: number): Promise<WorldBossEventRecord | null> {
    const event = this.events.get(eventNumber);
    return event ? { ...event } : null;
  }
  async ensureEvent(event: Pick<WorldBossEventRecord, "eventNumber" | "bossId" | "maxHp" | "settlesAt">): Promise<WorldBossEventRecord> {
    if (!this.events.has(event.eventNumber)) {
      this.events.set(event.eventNumber, { ...event, hp: event.maxHp, participants: 0, defeatedAt: null });
    }
    return { ...this.events.get(event.eventNumber)! };
  }
  async applyDamage(eventNumber: number, damage: number, newParticipant: boolean, at: Date): Promise<WorldBossEventRecord> {
    const event = this.events.get(eventNumber)!;
    event.hp = Math.max(0, event.hp - damage);
    if (newParticipant) event.participants += 1;
    if (event.hp === 0) event.defeatedAt ??= at;
    return { ...event };
  }
  async findPlayer(eventNumber: number, userId: string): Promise<WorldBossPlayerRecord | null> {
    const player = this.players.get(InMemoryWorldBossRepository.key(eventNumber, userId));
    return player ? { ...player } : null;
  }
  async lockPlayer(eventNumber: number, userId: string): Promise<WorldBossPlayerRecord> {
    const key = InMemoryWorldBossRepository.key(eventNumber, userId);
    if (!this.players.has(key)) {
      this.players.set(key, { eventNumber, userId, totalDamage: 0, bestDamage: 0, attacks: 0, dayKey: "", attacksToday: 0, settled: false, scoredAt: 0 });
    }
    return { ...this.players.get(key)! };
  }
  private patch(eventNumber: number, userId: string, patch: Partial<StoredPlayer>): void {
    Object.assign(this.players.get(InMemoryWorldBossRepository.key(eventNumber, userId))!, patch);
  }
  async saveAttempts(eventNumber: number, userId: string, dayKey: string, attacksToday: number): Promise<void> {
    this.patch(eventNumber, userId, { dayKey, attacksToday });
  }
  async saveDamage(eventNumber: number, userId: string, totals: Pick<WorldBossPlayerRecord, "totalDamage" | "bestDamage" | "attacks">, at: Date): Promise<void> {
    this.patch(eventNumber, userId, { ...totals, scoredAt: at.getTime() });
  }
  async markSettled(eventNumber: number, userId: string): Promise<void> {
    this.patch(eventNumber, userId, { settled: true });
  }

  private ranked(eventNumber: number): StoredPlayer[] {
    return [...this.players.values()].filter((entry) => entry.eventNumber === eventNumber && entry.attacks > 0)
      .sort((a, b) => b.totalDamage - a.totalDamage || a.scoredAt - b.scoredAt || a.userId.localeCompare(b.userId));
  }
  async rankOf(eventNumber: number, userId: string): Promise<number | null> {
    const index = this.ranked(eventNumber).findIndex((entry) => entry.userId === userId);
    return index < 0 ? null : index + 1;
  }
  async top(eventNumber: number, limit: number): Promise<WorldBossRankingRow[]> {
    return this.ranked(eventNumber).slice(0, limit)
      .map((entry) => ({ userId: entry.userId, name: entry.userId, iconId: null, level: 1, damage: entry.totalDamage }));
  }
  async insertBattle(battle: { battleId: string; userId: string; eventNumber: number }): Promise<void> {
    this.battles.set(battle.battleId, { ...battle, result: null, damage: 0 });
  }
  async lockBattle(battleId: string, userId: string): Promise<WorldBossBattleRecord | null> {
    const battle = this.battles.get(battleId);
    return battle && battle.userId === userId ? { ...battle } : null;
  }
  async finishBattle(battleId: string, damage: number, result: unknown): Promise<void> {
    Object.assign(this.battles.get(battleId)!, { damage, result });
  }
  async listUnsettled(now: Date, limit: number, userId?: string): Promise<Array<{ eventNumber: number; userId: string }>> {
    return [...this.players.values()]
      .filter((entry) => !entry.settled && (!userId || entry.userId === userId) && this.events.get(entry.eventNumber)!.settlesAt <= now)
      .slice(0, limit).map(({ eventNumber, userId: id }) => ({ eventNumber, userId: id }));
  }

  snapshot(): unknown {
    return structuredClone({ events: this.events, players: this.players, battles: this.battles });
  }
  restore(state: unknown): void {
    Object.assign(this, state);
  }
}
