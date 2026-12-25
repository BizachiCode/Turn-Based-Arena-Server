import { BaseBattleRuleset } from "./base-battle-ruleset";

/**
 * World Boss: the battle ends when the team is wiped, when the boss loses its whole HP or at the turn limit
 * (`metadata.turnLimit`, a draw). The score is the HP the boss lost, whatever the outcome.
 */
export class WorldBossBattleRuleset extends BaseBattleRuleset {
  readonly id = "world-boss-default";
  readonly mode = "world-boss" as const;
}
