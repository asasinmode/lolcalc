---
name: add-specific
description: End-to-end checklist for implementing or updating a champion (including ability variables, passives, and hooks), item, effect, or dragon specific across @lolcalc/core and @lolcalc/website. Use when adding or modifying game-entity specifics or filling in a champion's ability variables.
---

# Adding or Updating a Specific

## Scope

- **Champion ability variables only** (e.g. "Implement Twitch ability variables"): inspect game data (step 1), classify/add variables (step 2), verify (step 6), and end with the follow-up audit in step 7. Do **not** implement hooks, `basicAttackVars`, effects, `internalData`, UI controls, or `IMPLEMENTED_CHAMPION_IDS` unless the user's request asks for them.
- **Mechanics, state, hooks, items, effects, or dragons** (e.g. "implement Ambessa's R passive", "add Lulu's W effect"): follow the full checklist below.

## 1. Inspect game data first

Read [.agents/specifics.md](../../specifics.md) and inspect the generated `@lolcalc/data` entry before writing code:

```sh
node scripts/agent/inspectData.ts champ <ChampionId> [p|q|w|e|r]
node scripts/agent/inspectData.ts item <itemKeyOrId>
node scripts/agent/inspectData.ts effect <effectKey>
node scripts/agent/inspectData.ts dragon <DragonName> [stack|soul]
node scripts/agent/evalBuild.ts --champ <ChampionId> --level 18 --q 5 --w 5 --e 5 --r 3 --only abilities
```

For champions, check every variable in `tooltip`, `tooltipExtended`, and `tooltipExtendedBelowLine`, not just `dataValues` keys. If raw Community Dragon data is needed (e.g. hidden tick counts, `mSpellCalculations`, `LastHitData`), check `scripts/.cache/[patch]/game/data/characters/<id>/<id>.bin.json` (or `scripts/.cache/[patch]/`).

## 2. Ability variables (champions)

- **Flat typed variables:** Assign the matching `VariableType` in `meta` (`physical`, `magic`, `adaptive`, `true`, `heal`, `shield`, `hpRegen`, `affectedByTenacity`, `affectedBySlowResist`, `magicShield`). Negative slow percentages (e.g. `SlowPercent: -0.25`) still get `VariableType.affectedBySlowResist`.
- **Percent HP damage variables:** Leave raw `% max / missing / current HP` tooltip variables **untyped** (a damage `VariableType` runs MR and damage amps directly on the percentage). Add corresponding `isCustom: true` damage variables in `known`, `calculate(self, target)`, and `meta`, reading `championAbilityVariableValue(...)` directly so `GameCalculationModified` multipliers stay data-driven:
  - Max HP: `percent.value * targetMaxHP` (`Gwen.ts`)
  - Missing HP: clamp current HP to `targetMaxHP` first (`Ekko.ts`)
  - Current HP: `percent.value * Math.min(targetMaxHP, target.currentHealth.value)` (`Warwick.ts` Q)
- **Uninteresting:** List non-calculator values (non-CC durations, stack/monster caps, cooldown refund %, Grievous Wounds %, channel limits, falloff %, ranges).
- **DoT / multi-tick damage (`modifyMeta.ticks`):** For bleeds, burns, beams, zones, and multi-hits whose damage is dealt across ticks, set `modifyMeta(params) { return { ticks: ... }; }` (and add a custom per-tick variable if helpful). Prefer game data (`Malzahar.ts` E and R grasp, `Briar.ts`, `Corki.ts`, `item.ts` Liandry's/Blackfire Torch); if tick rate is missing, use a best-effort constant (like `Malzahar.ts`'s `rZoneTicksPerSecond = 2`) and flag it for review.
- **`modifyMeta.source`:** Keep the default unless verified or paired with its hook (e.g. `source: 'abilityOnHit'` with `basicAttackVars`). Flag uncertain tags for in-game confirmation.

## 3. Check reference specifics and docs

- Read the reference specifics listed in [.agents/specifics.md](../../specifics.md) for non-trivial hooks or state.
- Consult [damage.md](../../../packages/core/docs/damage.md) / [heal_shield.md](../../../packages/core/docs/heal_shield.md) before changing `damageIOVars` or damage/heal pipelines, and check [bugs.md](../../../packages/core/docs/bugs.md) for known unexpected behaviors.
- Search [special_mechanics.md](../../../packages/core/docs/special_mechanics.md) for the relevant `###` section on demand rather than reading the whole file.

## 4. Implement mechanics in `@lolcalc/core`

Follow the rules in [.agents/specifics.md](../../specifics.md) (state & serialization order, `EFFECT_STRINGIFY_IDS`, `HOOK_PRIORITIES`, stat snapshots, lazy loading / `IMPLEMENTED_CHAMPION_IDS`, item `ITEMS_BY_NAME` conventions, `bugs.md` inline comments). Additional reminder:

- **Basic-attack / on-hit hooks:** Leveled abilities in `basicAttackVars` must guard with `if (self.abilityLevels.value.<key> <= 0) return;`.

## 5. Wire UI in `@lolcalc/website` (if configurable)

Follow [.agents/website.md](../../website.md) (`defineChampionConfigEls` callbacks, auto-generated effect controls, `<script setup vapor lang="ts">`, and `--at-apply` styles).

## 6. Verify

- Sanity-check calculated stats, variables (including partial-HP targets for custom `%` HP vars), and tooltips with `scripts/agent/evalBuild.ts` or `scripts/agent/evalUrl.ts`.
- Add concrete, in-game-verified tests (or ask the user to verify edge-case numbers in-game; never fabricate expected test values).
- Run `pnpm check`, plus `pnpm typecheck:website` if website files changed (using LSP for per-file feedback).

## 7. Follow-up audit (variables-only requests)

When the user asked only for a champion's ability variables, finish by asking which unimplemented kit mechanics to tackle next and flagging any inferred/unverified values (e.g. hardcoded tick rates, Shojin/Actualizer on-hit behavior, or adding the champion to `IMPLEMENTED_CHAMPION_IDS`). Non-exhaustive examples to scan for:

- Ability or passive stat modifiers (e.g. Ambessa R)
- Basic-attack modifiers or on-hit damage (e.g. Varus W, Gwen passive)
- Self/ally/enemy effects an ability can apply (e.g. Lulu W, Karma E)
