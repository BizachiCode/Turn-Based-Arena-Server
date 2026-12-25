import assert from "node:assert/strict";

import { ArtifactConfigSchema, parseArtifactConfig, type ArtifactConfig } from "../src/config/ArtifactCatalog";
import { ArtifactGenerator, artifactMainStatValue, artifactUpgradeCost } from "../src/modules/artifact/artifact.generator";
import { parseArtifactLines } from "../src/modules/artifact/artifact.mapper";
import { ArtifactService } from "../src/modules/artifact/artifact.service";
import { WalletLedger } from "../src/modules/economy/wallet-ledger";
import { AppError } from "../src/shared/errors/app-error";
import { noAudit } from "../src/shared/kernel/audit";
import { FixedClock } from "../src/shared/kernel/clock";
import { Idempotency } from "../src/shared/kernel/idempotency";
import { createSeededRandom } from "../src/shared/kernel/random";
import { InMemoryArtifactRepository } from "./support/artifact-fakes";
import { currencyRulesOf, InMemoryUnitOfWork, InMemoryWalletRepository, SESSION } from "./support/fakes";
import { InMemoryRequestResultStore } from "./support/idempotency-fakes";

const USER = "user-1";
const OTHER = "user-2";
const isError = (code: string) => (error: unknown) => error instanceof AppError && error.errorCode === code;

function setup(patch: Partial<ArtifactConfig> = {}) {
  const config: ArtifactConfig = { ...ArtifactConfigSchema.parse({}), ...patch };
  const artifacts = new InMemoryArtifactRepository();
  const wallets = new InMemoryWalletRepository();
  const store = new InMemoryRequestResultStore();
  const uow = new InMemoryUnitOfWork().register(artifacts).register(wallets);
  const ledger = new WalletLedger(wallets, currencyRulesOf([{ id: "GO" }]), new FixedClock(0));
  const service = new ArtifactService({
    artifacts,
    generator: new ArtifactGenerator(() => config, createSeededRandom(7)),
    config: () => config,
    wearer: (id) => (id === "dragon_fire" ? { element: "fire_element", role: "Attack" } : undefined),
    ledger,
    uow,
    idempotency: new Idempotency(store, uow),
    audit: noAudit,
  });
  artifacts.characters.set(`${USER}|mon-1`, "dragon_fire");
  artifacts.characters.set(`${USER}|mon-2`, "dragon_fire");
  return { config, artifacts, wallets, ledger, service };
}

const balance = async (kit: ReturnType<typeof setup>) => (await kit.ledger.snapshot(USER, SESSION)).GO ?? 0;
const fund = (kit: ReturnType<typeof setup>, amount: number) => kit.ledger.credit(SESSION, USER, [{ currencyId: "GO", amount }]);

describe("Artifact config", () => {
  it("accepts PascalCase exports and rejects duplicate or inverted effects", () => {
    assert.equal(parseArtifactConfig('{"MaxLevel":10,"Sell":{"PerLevel":7}}').sell.perLevel, 7);
    assert.throws(() => parseArtifactConfig('{"effects":[{"effect":"Lifesteal","min":3,"max":1}]}'), /min is greater/);
    assert.throws(() => parseArtifactConfig('{"effects":[{"effect":"Lifesteal"},{"effect":"Lifesteal"}]}'), /Duplicate artifact effect/);
  });

  it("grows the main stat per level and adds the bonus at the maximum level", () => {
    const rule = { stat: "HPFlat" as const, base: 160, perLevel: 80, maxLevelBonus: 140 };
    assert.deepEqual([0, 14, 15].map((level) => artifactMainStatValue(rule, level, 15)), [160, 1280, 1500]);
    const config = ArtifactConfigSchema.parse({ upgradeCosts: [10, 20] });
    assert.deepEqual([0, 1, 9].map((level) => artifactUpgradeCost(config, level)), [10, 20, 20]);
  });

  it("reads the lines column as MySQL and MariaDB return it", () => {
    const lines = [{ effect: "Lifesteal", value: 2, rolls: 1 }];
    assert.deepEqual(parseArtifactLines(lines), lines);
    assert.deepEqual(parseArtifactLines(JSON.stringify(lines)), lines);
    assert.deepEqual(parseArtifactLines("not json"), []);
  });
});

describe("Artifact generation", () => {
  it("rolls valid artifacts: affinity of the slot, lines of the quality, one line per effect", () => {
    const { config } = setup();
    const generator = new ArtifactGenerator(() => config, createSeededRandom(11));
    for (let index = 0; index < 500; index += 1) {
      const artifact = generator.generate({}, `a${index}`);
      const pool = config.effects.filter((rule) => rule.slots.includes(artifact.slot));
      assert.ok(artifact.slot === "Element" ? config.elements.includes(artifact.affinity) : ["Attack", "Defense", "HP", "Support"].includes(artifact.affinity));
      assert.equal(artifact.lines.length, config.qualities[artifact.quality - 1].initialLines);
      assert.equal(new Set(artifact.lines.map((line) => line.effect)).size, artifact.lines.length);
      for (const line of artifact.lines) {
        const rule = pool.find((entry) => entry.effect === line.effect)!;
        assert.ok(rule && line.value >= rule.min && line.value <= rule.max);
      }
    }
  });

  it("keeps the fields of the spec and refuses unknown ones", () => {
    const { config } = setup();
    const generator = new ArtifactGenerator(() => config, createSeededRandom(3));
    const artifact = generator.generate({ slot: "Role", affinity: "Support", quality: 5, origin: "shop" }, "a1");
    assert.deepEqual([artifact.slot, artifact.affinity, artifact.quality, artifact.lines.length, artifact.origin], ["Role", "Support", 5, 4, "shop"]);
    assert.throws(() => generator.generate({ slot: "Hat" }, "a2"), isError("ARTIFACT_INVALID_PAYLOAD"));
    assert.throws(() => generator.generate({ slot: "Element", affinity: "Support" }, "a3"), isError("ARTIFACT_INVALID_PAYLOAD"));
    assert.throws(() => generator.generate({ affinity: "Support" }, "a4"), isError("ARTIFACT_INVALID_PAYLOAD"));
  });

  it("adds a line at each breakpoint until the maximum, then improves the existing ones", () => {
    const { config, artifacts } = setup();
    const generator = new ArtifactGenerator(() => config, createSeededRandom(5));
    const empty = artifacts.add(USER, { uid: "low" });
    assert.equal(generator.upgrade(empty, 2).lines.length, 0);
    const full = generator.upgrade(empty, 99);
    assert.equal(full.level, 15);
    assert.equal(full.lines.length, 4);
    assert.ok(full.lines.every((line) => line.rolls === 1));

    const legend = { ...empty, ...generator.generate({ slot: "Element", quality: 5 }, "top") };
    const upgraded = generator.upgrade(legend, 15);
    assert.equal(upgraded.lines.length, 4);
    assert.equal(upgraded.lines.reduce((sum, line) => sum + line.rolls, 0), 8);
    assert.ok(legend.lines.every((line) => line.rolls === 1), "the original lines are not modified");
  });
});

describe("ArtifactService", () => {
  it("grants up to the capacity: throws or skips the rest", async () => {
    const kit = setup({ capacity: 3 });
    assert.equal((await kit.service.grant(SESSION, USER, [{}, {}], { whenFull: "throw" })).length, 2);
    await assert.rejects(kit.service.grant(SESSION, USER, [{}, {}], { whenFull: "throw" }), isError("ARTIFACT_CAPACITY_FULL"));
    assert.equal((await kit.service.grant(SESSION, USER, [{}, {}], { whenFull: "skip" })).length, 1);
    assert.equal((await kit.service.list(USER)).items.length, 3);
    assert.equal((await kit.service.list(OTHER)).items.length, 0);
  });

  it("knows which reward entries it can create", () => {
    const { service } = setup();
    assert.equal(service.canGrant({}), true);
    assert.equal(service.canGrant({ slot: "Role", affinity: "HP" }), true);
    assert.equal(service.canGrant({ slot: "Role", affinity: "fire_element" }), false);
    assert.equal(service.canGrant({ affinity: "HP" }), false);
  });

  it("equips only on a matching monster and returns the previous artifact to the inventory", async () => {
    const kit = setup();
    kit.artifacts.add(USER, { uid: "fire-1" });
    kit.artifacts.add(USER, { uid: "fire-2" });
    kit.artifacts.add(USER, { uid: "water", affinity: "water_element" });
    kit.artifacts.add(USER, { uid: "attack", slot: "Role", affinity: "Attack" });

    await kit.service.equip(USER, "fire-1", "mon-1");
    await kit.service.equip(USER, "attack", "mon-1");
    assert.equal((await kit.service.equip(USER, "fire-2", "mon-1")).equippedToUid, "mon-1");
    assert.equal(kit.artifacts.row("fire-1")!.equippedToUid, null);
    assert.equal(kit.artifacts.row("attack")!.equippedToUid, "mon-1");

    // Moving it to another monster takes it off the first one.
    await kit.service.equip(USER, "fire-2", "mon-2");
    assert.deepEqual((await kit.service.listEquippedOn(USER, ["mon-1"])).map((entry) => entry.uid), ["attack"]);

    await assert.rejects(kit.service.equip(USER, "water", "mon-1"), isError("ARTIFACT_WRONG_AFFINITY"));
    await assert.rejects(kit.service.equip(USER, "nope", "mon-1"), isError("ARTIFACT_NOT_FOUND"));
    await assert.rejects(kit.service.equip(OTHER, "fire-1", "mon-1"), isError("ROSTER_CHARACTER_NOT_FOUND"));
    kit.artifacts.characters.set(`${OTHER}|theirs`, "dragon_fire");
    await assert.rejects(kit.service.equip(OTHER, "fire-1", "theirs"), isError("ARTIFACT_NOT_FOUND"));
  });

  it("unequips a slot", async () => {
    const kit = setup();
    kit.artifacts.add(USER, { uid: "a", equippedToUid: "mon-1" });
    await kit.service.unequip(USER, "mon-1", "Role");
    assert.equal(kit.artifacts.row("a")!.equippedToUid, "mon-1");
    await kit.service.unequip(USER, "mon-1", "Element");
    assert.equal(kit.artifacts.row("a")!.equippedToUid, null);
  });

  it("charges every level, stops at the maximum and replays a repeated request", async () => {
    const kit = setup({ upgradeCosts: [100, 200, 300] });
    kit.artifacts.add(USER, { uid: "a" });
    await fund(kit, 1000);

    const first = await kit.service.upgrade(USER, "a", 3, "req-1");
    assert.deepEqual([first.levels, first.spent, first.artifact.level, first.artifact.lines.length], [3, 600, 3, 1]);
    assert.equal(first.artifact.mainStatValue, 25);
    assert.deepEqual((await kit.service.upgrade(USER, "a", 3, "req-1")).artifact, first.artifact);
    assert.equal(await balance(kit), 400);

    await assert.rejects(kit.service.upgrade(USER, "a", 2), isError("ECON_INSUFFICIENT_FUNDS"));
    assert.equal(kit.artifacts.row("a")!.level, 3);

    kit.artifacts.row("a")!.level = 14;
    assert.equal((await kit.service.upgrade(USER, "a", 10)).artifact.level, 15);
    await assert.rejects(kit.service.upgrade(USER, "a", 1), isError("ARTIFACT_AT_MAX_LEVEL"));
    await assert.rejects(kit.service.upgrade(OTHER, "a", 1), isError("ARTIFACT_NOT_FOUND"));
  });

  it("sells free artifacts in one go, never locked, equipped or foreign ones", async () => {
    const kit = setup();
    kit.artifacts.add(USER, { uid: "a", quality: 2, level: 3 });
    kit.artifacts.add(USER, { uid: "b" });
    kit.artifacts.add(USER, { uid: "locked", locked: true });
    kit.artifacts.add(USER, { uid: "worn", equippedToUid: "mon-1" });
    kit.artifacts.add(OTHER, { uid: "theirs" });

    await assert.rejects(kit.service.sell(USER, ["a", "locked"]), isError("ARTIFACT_LOCKED"));
    await assert.rejects(kit.service.sell(USER, ["a", "worn"]), isError("ARTIFACT_EQUIPPED"));
    await assert.rejects(kit.service.sell(USER, ["a", "theirs"]), isError("ARTIFACT_NOT_FOUND"));
    assert.equal(kit.artifacts.rows.length, 5);

    const sold = await kit.service.sell(USER, ["a", "b", "a"], "sale-1");
    assert.deepEqual([sold.removedUids, sold.gained], [["a", "b"], 2000 + 1500 + 1000]);
    assert.equal((await kit.service.sell(USER, ["a", "b"], "sale-1")).gained, 4500);
    assert.equal(await balance(kit), 4500);
  });

  it("locks owned artifacts only", async () => {
    const kit = setup();
    kit.artifacts.add(USER, { uid: "a" });
    assert.deepEqual(await kit.service.setLock(USER, "a", true), { artifactUid: "a", locked: true });
    await assert.rejects(kit.service.setLock(OTHER, "a", false), isError("ARTIFACT_NOT_FOUND"));
  });

  it("turned off: nothing can be equipped or upgraded and battles ignore the artifacts", async () => {
    const kit = setup({ enabled: false });
    kit.artifacts.add(USER, { uid: "a", equippedToUid: "mon-1" });
    await assert.rejects(kit.service.equip(USER, "a", "mon-1"), isError("ARTIFACTS_DISABLED"));
    await assert.rejects(kit.service.upgrade(USER, "a", 1), isError("ARTIFACTS_DISABLED"));
    assert.deepEqual(await kit.service.listEquippedOn(USER, ["mon-1"]), []);
  });
});
