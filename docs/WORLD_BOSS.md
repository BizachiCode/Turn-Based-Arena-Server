# World Boss

One boss shared by every player. During an event each player attacks it a few times a day, the damage of all attacks is
taken from the same HP, and a ranking orders the players by their total damage. This page has the rules, the settings and
how the server and the Unity client implement them. The messages are in [`PROTOCOL.md`](PROTOCOL.md) (`world_boss` and
`battle_start_world_boss`).

## Rules

| Item | Rule |
| --- | --- |
| Events | Event 1 starts at `anchor` (UTC) and a new one starts every `cycleDays`. The boss can be attacked during the first `activeDays`; the rest of the cycle is a break. The bosses rotate through the list. |
| Attempts | `attemptsPerDay` attacks per player. They come back at `resetHourUtc`. An attempt is spent when the battle starts and is not returned. |
| Team | Up to `frontSlots + backSlots` owned monsters with a leader. Nothing is locked: the same team can attack again. |
| Battle | The team fights the boss alone. It ends when the team is defeated, when the boss loses its whole HP or after `turnLimit` turns. Leader skills limited to dungeons work here. |
| Score | The HP the boss lost, whatever the outcome. Surrendering or leaving scores the damage dealt so far. |
| Shared HP | Every attack takes its damage from the HP of the event. After it reaches 0 the boss can still be attacked until the event ends: the attacks keep counting for the ranking and their rewards. |
| Attack reward | The highest entry of `damageTiers` that the damage reached, granted with the result. With a full inventory it goes to the mailbox. |
| Ranking | Total damage of the event. On a tie, the player who got there first is ahead. |
| Event reward | Sent by mail after the event: the first entry of `rankTiers` that the final rank reaches, plus `defeatRewards` for every participant when the boss was defeated. |
| Late battles | A battle that is still running when the event ends counts if it finishes within `settleDelayMinutes`. After that the attack reward is granted, but the damage is not ranked (`counted: false`). |

## Settings (`world_boss.json`)

Exported from the Unity `WorldBossConfig` asset. Schema: `src/config/WorldBossCatalog.ts`. Defaults:

```jsonc
{
  "enabled": true,
  "anchor": "2026-01-05T00:00:00Z",  // exact format yyyy-MM-ddTHH:mm:ssZ
  "cycleDays": 7, "activeDays": 7,   // activeDays <= cycleDays
  "settleDelayMinutes": 15,
  "attemptsPerDay": 3, "resetHourUtc": 0,
  "turnLimit": 80,                   // turns of every unit count
  "frontSlots": 4, "backSlots": 0,
  "rankingSize": 50,
  "bosses": [{
    "id": "inferno_dragon",          // [A-Za-z0-9_-], translation key text_world_boss_<id>
    "name": "Inferno Dragon",        // fallback text
    "characterId": "dragon_fire",    // model, element, skills and passives
    "star": 6, "level": 40, "awakeningIndex": 0, "skillLevels": [],
    "maxHp": 50000000,               // shared HP of the event
    "hpScalingFactor": 1, "attackFactor": 1, "defenseFactor": 1, "speedBonus": 0 }],
  "damageTiers": [{ "id": "f", "name": "F", "minDamage": 0, "rewards": { … } }, …],       // ascending, the first at 0
  "rankTiers": [{ "id": "rank_1", "maxRank": 1, "maxPercent": 0, "rewards": { … } }, …],  // best tier first
  "defeatRewards": { … }
}
```

`rewards` is a reward bundle like those of the shop: `currencies`, `characters`, `scrolls`, `runes`, `artifacts`,
`constructions`. A rank tier uses `maxRank` (a place), `maxPercent` (the best X% of the participants) or both.

**Balancing.** The boss uses the stats of its monster at `star`, `level` and `awakeningIndex`, times `attackFactor` and
`defenseFactor`. `maxHp` is only the shared pool, so set it from the number of players you expect:
`players * attemptsPerDay * activeDays * average damage`. Effects that depend on the target's maximum HP (damage over
time, bombs, skills that hit for a part of the maximum HP) use the monster's own HP times `hpScalingFactor` instead of the
shared pool. A single battle starts with at most 2,000,000,000 HP, which is also the highest score of one attack.

**Changing the settings of a running event.** The event keeps the boss and the maximum HP it started with. Tiers,
attempts, the turn limit and the strength of the boss change with the import. Changing `anchor` or `cycleDays` renumbers
the events, so do it only before the first release or between two events, with a number that was not used yet.

## Server

- Module `src/modules/world-boss/`: `world-boss.room.ts` (state and ranking), `world-boss.service.ts` (events, ranking,
  event rewards), `world-boss-battle.service.ts` (start and settlement of an attack), `world-boss-session.factory.ts`
  (builds the battle), `world-boss.domain.ts` (windows and tiers, pure), `world-boss.repository.ts`.
- The battle runs in the `battle_pve` room (`battle_start_world_boss`), so commands, auto play, reconnection and the
  rule of one live battle per player are the same as in PvE.
- Starting spends the attempt and records the battle in one transaction. Settling happens once per battle id, also in one
  transaction: ranking score, attack reward and shared HP. The shared HP row is locked last, because every attack of the
  server waits for that lock. A repeated call returns the stored result.
- Tables: `world_boss_events` (one row per event, created by the first request), `world_boss_players` (score, attempts of
  the day, settled flag) and `world_boss_battles` (one row per attack, deleted after 30 days by the retention job).
- Event rewards are sent once per player and event: when the player opens the World Boss again, or by `WorldBossJob`,
  which runs every 10 minutes. The mail has the receipt key `world_boss:<event>`.
- The client sends the team only. The damage is read from the battle state on the server.
- Audit log: `WORLD_BOSS_ATTACK`, `WORLD_BOSS_EVENT`.
- Tests: `test/service_world_boss_test.ts`.

## Unity client

- Settings: `WorldBossConfig` (`Res/GameData/WorldBoss/`), exported by `WorldBossJsonExporter`. Rules shared by both
  backends: `WorldBossRules`. Texts: `WorldBossText` and the `Scene_WorldBoss` translation table.
- `IWorldBossBackend` in `BackendModules.cs`, implemented by `OfflineWorldBossService` and `WebSocketWorldBossHandler`.
- Offline there are no other players, so `OfflineWorldBossService` simulates them: `simulatedPlayers` rivals (a field of the
  Unity asset, not exported) fill the ranking and take HP from the boss during the event. The player's own attacks,
  attempts and rewards follow the rules above.
- `UIWorldBoss` is the screen (boss, ranking, rewards, team popup). In battle, `WorldBossBattlePanel` shows the damage and
  the grade, and `WorldBossResultPanel` the result.
