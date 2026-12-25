import assert from "node:assert/strict";
import path from "node:path";

import { reloadCharacterCatalog, reloadCharacterCatalogFromFile } from "../src/config/CharacterCatalog";
import { reloadLeaderSkillCatalog, reloadLeaderSkillCatalogFromFile } from "../src/config/LeaderSkillCatalog";
import { emptyPayload } from "../src/config/ShopCatalog";
import { parseWorldBossConfig, WorldBossConfigSchema, type WorldBossConfig } from "../src/config/WorldBossCatalog";
import type { RosterCache } from "../src/modules/roster/roster.cache";
import type { RuneCache } from "../src/modules/rune/rune.cache";
import type { CharacterDto } from "../src/modules/roster/roster.dto";
import type { MailDraft, MailSendOptions } from "../src/modules/mail/mail.service";
import { WorldBossBattleService, worldBossDamage } from "../src/modules/world-boss/world-boss-battle.service";
import { MAX_BATTLE_HP, WORLD_BOSS_UNIT_ID, WorldBossSessionFactory } from "../src/modules/world-boss/world-boss-session.factory";
import { bossOfEvent, damageTierFor, isWorldBossOpen, mergeBundles, rankTierFor, worldBossWindow, worldBossWindowAt } from "../src/modules/world-boss/world-boss.domain";
import { WorldBossService } from "../src/modules/world-boss/world-boss.service";
import { AppError } from "../src/shared/errors/app-error";
import { noAudit } from "../src/shared/kernel/audit";
import { FixedClock } from "../src/shared/kernel/clock";
import { InMemoryUnitOfWork, SESSION } from "./support/fakes";
import { rewardKit } from "./support/reward-kit";
import { InMemoryWorldBossRepository } from "./support/world-boss-fakes";

const DAY = 86_400_000;
const ANCHOR = Date.UTC(2026, 0, 5);
const isError = (code: string) => (error: unknown) => error instanceof AppError && error.errorCode === code;

const BASE: WorldBossConfig = WorldBossConfigSchema.parse({
  turnLimit: 30,
  bosses: [
    { id: "one", name: "Boss One", characterId: "dragon_fire", star: 3, level: 10, maxHp: 1_000_000 },
    { id: "two", name: "Boss Two", characterId: "dragon_water", star: 3, level: 10, maxHp: 2_000_000 },
  ],
  damageTiers: [
    { id: "low", name: "C", minDamage: 0, rewards: { currencies: [{ currencyId: "GO", amount: 100 }] } },
    { id: "high", name: "A", minDamage: 500, rewards: { currencies: [{ currencyId: "GO", amount: 1000 }], artifacts: [{ quantity: 1 }] } },
  ],
  rankTiers: [
    { id: "first", maxRank: 1, rewards: { currencies: [{ currencyId: "DM", amount: 50 }] } },
    { id: "rest", maxPercent: 100, rewards: { currencies: [{ currencyId: "DM", amount: 5 }] } },
  ],
  defeatRewards: { currencies: [{ currencyId: "DM", amount: 10 }] },
});

describe("World Boss rules", () => {
  it("runs one event per cycle from the anchor, with an optional break", () => {
    const config = { ...BASE, cycleDays: 7, activeDays: 6, settleDelayMinutes: 10 };
    const first = worldBossWindowAt(config, ANCHOR);
    assert.deepEqual([first.number, first.startsAt, first.endsAt, first.settlesAt, first.nextStartsAt], [1, ANCHOR, ANCHOR + 6 * DAY, ANCHOR + 6 * DAY + 600_000, ANCHOR + 7 * DAY]);
    assert.equal(isWorldBossOpen(first, ANCHOR + 6 * DAY - 1), true);
    assert.equal(isWorldBossOpen(first, ANCHOR + 6 * DAY), false);
    assert.equal(worldBossWindowAt(config, ANCHOR + 7 * DAY).number, 2);
    const before = worldBossWindowAt(config, ANCHOR - DAY);
    assert.deepEqual([before.number, isWorldBossOpen(before, ANCHOR - DAY)], [1, false]);
    assert.deepEqual([1, 2, 3].map((number) => bossOfEvent(config, number).id), ["one", "two", "one"]);
    assert.deepEqual(worldBossWindow(config, 2), worldBossWindowAt(config, ANCHOR + 8 * DAY));
  });

  it("picks the damage tier and the rank tier", () => {
    assert.deepEqual([0, 499, 500, 9999].map((damage) => damageTierFor(BASE.damageTiers, damage).id), ["low", "low", "high", "high"]);
    const tiers = WorldBossConfigSchema.parse({}).rankTiers;
    assert.deepEqual([[1, 1], [2, 1000], [10, 1000], [11, 1000], [100, 1000], [101, 1000], [500, 1000], [501, 1000]].map(([rank, total]) => rankTierFor(tiers, rank, total)?.id),
      ["rank_1", "rank_3", "rank_10", "top_10", "top_10", "top_50", "top_50", "all"]);
    assert.equal(rankTierFor([], 1, 1), null);
  });

  it("merges bundles by currency", () => {
    const merged = mergeBundles(
      { ...emptyPayload(), currencies: [{ currencyId: "DM", amount: 5 }] },
      { ...emptyPayload(), currencies: [{ currencyId: "DM", amount: 10 }, { currencyId: "GO", amount: 1 }], artifacts: [{ slot: null, affinity: null, quality: 3, quantity: 1 }] },
    );
    assert.deepEqual(merged.currencies, [{ currencyId: "DM", amount: 15 }, { currencyId: "GO", amount: 1 }]);
    assert.equal(merged.artifacts.length, 1);
  });

  it("validates the config", () => {
    const invalid = (patch: object, message: RegExp) => assert.throws(() => parseWorldBossConfig(JSON.stringify(patch)), message);
    invalid({ activeDays: 8, cycleDays: 7 }, /activeDays/);
    invalid({ damageTiers: [{ id: "a", name: "A", minDamage: 5 }] }, /minDamage 0/);
    invalid({ damageTiers: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }, /strictly ascending/);
    invalid({ rankTiers: [{ id: "a" }] }, /maxRank or maxPercent/);
    invalid({ bosses: [{ id: "a", name: "A", characterId: "x" }, { id: "a", name: "A", characterId: "x" }] }, /Duplicate world boss boss/);
    assert.equal(parseWorldBossConfig("{}").bosses.length, 5);
  });
});

describe("World Boss events and battles", () => {
  before(async () => {
    await reloadCharacterCatalogFromFile(path.resolve("game_config/characters.json"));
    await reloadLeaderSkillCatalogFromFile(path.resolve("game_config/leader_skills.json"));
  });
  after(() => {
    reloadCharacterCatalog();
    reloadLeaderSkillCatalog();
  });

  const monster = (uid: string, characterId = "dragon_water"): CharacterDto => ({
    uid, characterId, stars: 5, level: 30, currentExp: 0, awakened: false, awakeningIndex: 0, skillLevels: [1, 1, 1], locked: false, createdAtIso: null,
  });

  function setup(patch: Partial<WorldBossConfig> = {}) {
    const config: WorldBossConfig = { ...BASE, ...patch };
    const clock = new FixedClock(ANCHOR + DAY + 1000);
    const repo = new InMemoryWorldBossRepository();
    const { kit, rewards, ledger, wallets } = rewardKit(clock);
    const mails: Array<{ userId: string; draft: MailDraft; key?: string }> = [];
    const mail = {
      sendInSession: async (_session: unknown, userId: string, draft: MailDraft, options: MailSendOptions = {}) => {
        if (options.receiptKey && mails.some((entry) => entry.userId === userId && entry.key === options.receiptKey)) return false;
        mails.push({ userId, draft, key: options.receiptKey });
        return true;
      },
      notify: async () => undefined,
    };
    const uow = new InMemoryUnitOfWork().register(repo).register(wallets);
    const worldBoss = new WorldBossService({ repo, uow, clock, audit: noAudit, config: () => config, characterElement: () => "fire_element", mail });
    const noCache = { invalidate: async () => undefined };
    const battles = new WorldBossBattleService({
      worldBoss, repo, rewards, ledger, mail, uow, clock, audit: noAudit,
      sessions: new WorldBossSessionFactory({
        loadRoster: async (userId, uids) => uids.filter((uid) => uid.startsWith(userId)).map((uid) => monster(uid)),
        loadEquippedRunes: async () => [],
      }),
      rosterCache: noCache as unknown as RosterCache,
      runeCache: noCache as unknown as RuneCache,
      config: () => config,
    });
    const team = (userId: string) => ({ uidsInSlots: [`${userId}-1`, `${userId}-2`], leaderSlotIndex: 0 });
    /** Starts an attack and plays it on auto to the end. */
    const attack = async (userId: string) => {
      const session = await battles.startBattle(userId, team(userId));
      let step = session.start();
      for (let turn = 0; turn < 500 && !step.finished; turn += 1) step = session.usePlayerAuto();
      assert.equal(step.finished, true);
      return { session, step, result: await battles.settle(userId, session.battleId, step) };
    };
    return { config, clock, repo, kit, ledger, mails, worldBoss, battles, team, attack };
  }

  it("scores the HP the boss lost, lowers the shared HP and pays the tier of the attack", async () => {
    const kit = setup();
    const { result, step } = await kit.attack("ann");
    const damage = result.worldBoss.damage;
    assert.ok(damage > 500, `damage ${damage}`);
    assert.equal(damage, 1_000_000 - step.state.units[WORLD_BOSS_UNIT_ID].currentHp);
    assert.equal(step.state.mode, "world-boss");
    assert.equal(result.victory, false);
    assert.deepEqual([result.worldBoss.tierId, result.worldBoss.rank, result.worldBoss.newBest, result.worldBoss.counted], ["high", 1, true, true]);
    assert.equal(result.worldBoss.hp, 1_000_000 - damage);
    assert.equal(result.wallet.GO, 1000);
    assert.equal(result.grants.artifacts.length, 1);

    const state = await kit.worldBoss.getState("ann");
    assert.deepEqual([state.event.hp, state.event.participants, state.me.totalDamage, state.me.attemptsLeft, state.me.rank], [1_000_000 - damage, 1, damage, 2, 1]);
    assert.equal((await kit.worldBoss.getRanking("bob")).entries[0].isMe, false);
  });

  it("fights with at most 2 billion HP when the shared HP of the event is larger", async () => {
    const maxHp = 5_000_000_000;
    const kit = setup({ bosses: [{ ...BASE.bosses[0], maxHp }] });
    const { result, step } = await kit.attack("ann");
    const boss = step.state.units[WORLD_BOSS_UNIT_ID];
    assert.deepEqual([boss.maxHp, step.state.metadata.worldBossHp], [MAX_BATTLE_HP, MAX_BATTLE_HP]);
    assert.ok(result.worldBoss.damage > 0);
    assert.equal(result.worldBoss.damage, MAX_BATTLE_HP - boss.currentHp);
    assert.equal(result.worldBoss.hp, maxHp - result.worldBoss.damage);
  });

  it("settles a battle once", async () => {
    const kit = setup();
    const { session, step, result } = await kit.attack("ann");
    assert.deepEqual(await kit.battles.settle("ann", session.battleId, step), result);
    assert.equal((await kit.worldBoss.getState("ann")).me.attacks, 1);
    await assert.rejects(kit.battles.settle("bob", session.battleId, step), isError("BATTLE_NOT_STARTED"));
  });

  it("limits the attacks per game day; leaving scores the damage so far", async () => {
    const kit = setup({ attemptsPerDay: 2 });
    await kit.attack("ann");
    const left = await kit.battles.startBattle("ann", kit.team("ann"));
    left.start();
    const abandoned = await kit.battles.settle("ann", left.battleId, left.lastResult);
    assert.equal(abandoned.worldBoss.damage, worldBossDamage(left.lastResult));
    await assert.rejects(kit.battles.startBattle("ann", kit.team("ann")), isError("WORLD_BOSS_NO_ATTEMPTS"));

    kit.clock.advance(DAY);
    assert.equal((await kit.worldBoss.getState("ann")).me.attemptsLeft, 2);
    await kit.attack("ann");
  });

  it("refuses foreign monsters without spending the attempt", async () => {
    const kit = setup();
    await assert.rejects(kit.battles.startBattle("ann", { uidsInSlots: ["bob-1"], leaderSlotIndex: 0 }), isError("UNIT_NOT_OWNED"));
    await assert.rejects(kit.battles.startBattle("ann", { uidsInSlots: [], leaderSlotIndex: 0 }), isError("NO_UNITS"));
    assert.equal((await kit.worldBoss.getState("ann")).me.attemptsLeft, 3);
  });

  it("is closed during the break and when it is turned off", async () => {
    const kit = setup({ activeDays: 1 });
    await assert.rejects(kit.battles.startBattle("ann", kit.team("ann")), isError("WORLD_BOSS_CLOSED"));
    assert.equal((await kit.worldBoss.getState("ann")).event.open, false);
    await assert.rejects(setup({ enabled: false }).worldBoss.getState("ann"), isError("WORLD_BOSS_DISABLED"));
  });

  it("sends the attack reward by mail when the inventory is full", async () => {
    const kit = setup();
    kit.kit.artifactRoom = 0;
    const { result } = await kit.attack("ann");
    assert.equal(result.mailed, true);
    assert.deepEqual(result.grants.currencies, []);
    assert.equal(result.wallet.GO ?? 0, 0);
    assert.equal(kit.mails[0].draft.attachments!.artifacts.length, 1);
    assert.equal((await kit.worldBoss.getState("ann")).me.attacks, 1);
  });

  it("mails the rank reward once after the event, with the bonus of a defeated boss", async () => {
    const kit = setup();
    await kit.attack("ann");
    await kit.attack("ann");
    await kit.attack("bob");
    kit.repo.events.get(1)!.hp = 1;
    const last = await kit.attack("bob");
    assert.deepEqual([last.result.worldBoss.hp, last.result.worldBoss.defeated], [0, true]);

    kit.clock.set(new Date(ANCHOR + 7 * DAY + 60_000));
    assert.equal(await kit.worldBoss.settleEndedEvents(), 0, "the settle delay has not passed");
    kit.clock.set(new Date(ANCHOR + 7 * DAY + 16 * 60_000));
    const state = await kit.worldBoss.getState("ann");
    assert.deepEqual([state.event.number, state.event.bossId, state.me.attacks], [2, "two", 0]);
    assert.equal(await kit.worldBoss.settleEndedEvents(), 1, "bob only: ann was settled by her state request");
    assert.equal(await kit.worldBoss.settleEndedEvents(), 0);

    assert.equal(kit.mails.length, 2);
    const ranks = [...kit.mails].sort((a, b) => Number(a.draft.params![1]) - Number(b.draft.params![1]));
    assert.deepEqual(ranks.map((entry) => entry.draft.attachments!.currencies), [[{ currencyId: "DM", amount: 60 }], [{ currencyId: "DM", amount: 15 }]]);
    assert.ok(ranks.every((entry) => entry.key === "world_boss:1" && entry.draft.bodyKey === "text_mail_world_boss_body_defeated"));
    assert.match(ranks[0].draft.title!, /Boss One/);
  });

  it("does not rank a battle that ends after the event was settled, but pays its reward", async () => {
    const kit = setup();
    const session = await kit.battles.startBattle("ann", kit.team("ann"));
    session.start();
    kit.clock.set(new Date(ANCHOR + 8 * DAY));
    const result = await kit.battles.settle("ann", session.battleId, session.lastResult);
    assert.deepEqual([result.worldBoss.counted, result.worldBoss.rank, result.worldBoss.hp], [false, null, 1_000_000]);
    assert.ok((await kit.ledger.snapshot("ann", SESSION)).GO! > 0);
  });

  it("keeps max-HP based effects proportional to the monster, not to the shared HP", async () => {
    const kit = setup();
    const session = await kit.battles.startBattle("ann", kit.team("ann"));
    const boss = session.start().state.units[WORLD_BOSS_UNIT_ID];
    assert.ok(boss.hpScalingBasis! > 0 && boss.hpScalingBasis! < 100_000, `basis ${boss.hpScalingBasis}`);
    assert.equal(boss.isBoss, true);
  });
});
