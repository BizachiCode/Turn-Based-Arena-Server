# Artifacts

Artifacts are the second gear layer, on top of the runes. Every monster has two artifact slots: one that depends on its
element and one that depends on its role. This page has the rules, the settings and how the server and the Unity client
implement them. The messages are in [`PROTOCOL.md`](PROTOCOL.md) (`artifact`), the battle formulas in
[`BATTLE_RULES.md`](BATTLE_RULES.md).

## Rules

| Item | Rule |
| --- | --- |
| Slots | `Element` and `Role`, one artifact each. |
| Affinity | Fixed when the artifact is created. An Element artifact fits monsters of its element, a Role artifact monsters of its role (`Attack`, `Defense`, `HP`, `Support`). Anything else answers `ARTIFACT_WRONG_AFFINITY`. |
| Quality | 1 (Normal) to 5 (Legendary), the scale of the runes. It sets the number of effect lines of a new artifact and its sale price. |
| Main stat | One flat stat: `HPFlat`, `ATKFlat` or `DEFFlat`. Value = `base + perLevel * level`, plus `maxLevelBonus` at the maximum level. |
| Effect lines | Up to `maxLines` different effects, each a whole percent (see [Effects](#effects)). |
| Upgrade | Costs a currency and never fails. At every level in `breakpoints` the artifact gets a new line, or, with all lines filled, one random line grows by another roll. |
| Equip | Replaces the artifact worn in the slot, which goes back to the inventory. An artifact worn by another monster moves to the new one. No cost. |
| Monster removed | Selling or consuming a monster returns its artifacts to the inventory. |
| Lock | A locked artifact cannot be sold. It can still be equipped and upgraded. |
| Sale | `sell.perQuality * quality + sell.perLevel * level`. Locked or worn artifacts are refused, and a sale of several is all or nothing. |
| Inventory | `capacity` artifacts per account, worn ones included. A reward that does not fit fails the claim with `ARTIFACT_CAPACITY_FULL` and nothing is granted. World Boss attack rewards go to the mailbox instead. |

Artifacts come from reward bundles: World Boss, mail, shop items, missions, check-in, guild quests and story dialogues.
A bundle entry is `{ slot?, affinity?, quality?, quantity }`; every field left out is rolled.

## Effects

| Effect | Slots | In battle |
| --- | --- | --- |
| `DamageDealt` | both | more damage with every hit |
| `DamageReduction` | both | less damage from every hit received; all lines together stop at 50% |
| `AdvantageDamage` | Element | more damage to targets that the attacker's element beats |
| `CritDamage` | Element | added to the Critical Damage stat |
| `Lifesteal` | Element | heals part of the damage dealt; adds to the Vampire rune set |
| `BossDamage` | Role | more damage to boss units |
| `HealingDone` | Role | stronger heals from the unit's skills |
| `Counterattack` | Role | chance to counterattack; adds to the Revenge rune set |

The same effect on both artifacts adds up. Artifacts work in every mode: stages, dungeons, towers, arena, friendly battles
and the World Boss. They count for both teams, so an arena defense uses the artifacts its monsters wear when the
battle starts.

## Settings (`artifacts.json`)

Exported from the Unity `ArtifactDefinition` asset. Schema: `src/config/ArtifactCatalog.ts`. Defaults:

```jsonc
{
  "enabled": true,                 // false: no equip or upgrade, and battles ignore artifacts
  "capacity": 200,                 // 1..500
  "maxLevel": 15,                  // 1..30
  "upgradeCurrencyId": "GO",
  "upgradeCosts": [1000, 1500, …], // cost of leaving level 0, 1, 2…; the last entry repeats
  "breakpoints": [3, 6, 9, 12],
  "maxLines": 4,                   // 1..6
  "qualities": [                   // exactly 5, Normal to Legendary
    { "initialLines": 0, "weight": 40 }, { "initialLines": 1, "weight": 30 }, { "initialLines": 2, "weight": 18 },
    { "initialLines": 3, "weight": 9 },  { "initialLines": 4, "weight": 3 }],
  "mainStats": [{ "stat": "HPFlat", "base": 160, "perLevel": 80, "maxLevelBonus": 140 }, …],
  "effects": [{ "effect": "DamageDealt", "slots": ["Element", "Role"], "min": 1, "max": 3 }, …],
  "elements": ["fire_element", "water_element", "ground_element", "light_element", "dark_element"],
  "sell": { "currencyId": "GO", "perQuality": 1000, "perLevel": 500 }
}
```

`min` and `max` are the limits of one roll. A line starts with one roll and gets another one each time it is improved.
The server refuses a file with a repeated main stat or effect, or with `min` above `max`.

The role of a monster comes from `characters.json` (`role`). Files exported before 1.1 do not have it, and their
monsters cannot wear Role artifacts: export the characters again when you update.

To add an element, add its id to `elements` and its look to the Unity asset. To add an effect, add it to
`artifact-constants.ts` and the Unity `ArtifactEffect` enum (at the end), then apply it in `player-battle-stats.ts` or
`artifact-effects.ts` and in the C# port of those files.

## Server

- Module `src/modules/artifact/`: `artifact.room.ts` (room `artifact`), `artifact.service.ts` (rules),
  `artifact.generator.ts` (rolls, upgrades and prices, pure), `artifact.repository.ts` (every query scoped by the session
  `userId`), `artifact.validation.ts`.
- Tables: `user_artifacts` (unique index on the monster and the slot, so a monster never wears two artifacts in one slot)
  and `user_artifact_inventories` (one row per player, locked while artifacts are granted, so two rewards at the same
  time cannot pass the capacity).
- `artifacts/upgrade` and `artifacts/sell` accept a `requestId` and are idempotent. Sales are written to the audit log
  (`ARTIFACT_SELL`).
- Battles: `player-battle-stats.ts` adds the main stat, critical damage, lifesteal and counterattack to the unit when the
  battle is created. The other effects are stored in `metadata.artifactEffects` and read by the damage and heal formulas
  (`battle-core/domain/artifact-effects.ts`).
- Tests: `test/service_artifact_test.ts`, `test/battle_artifact_effects_test.ts`.

## Unity client

- Settings: `ArtifactDefinition` (`Res/GameData/Artifacts/`), exported by `ArtifactJsonExporter`. Rules shared by both
  backends: `ArtifactRules`. Texts: `ArtifactText` and the `Scene_Artifacts` translation table.
- `IArtifactBackend` in `BackendModules.cs`, implemented by `OfflineArtifactService` and `WebSocketArtifactHandler`.
  `ArtifactInventory` keeps the local copy that the screens read.
- `CharacterArtifactsTab` is the Artifacts tab of the monster screen: the artifacts that fit the selected slot, with equip,
  upgrade, lock and sell.
