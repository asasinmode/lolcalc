import assert from 'node:assert';
import test from 'node:test';
import { computeAbilityDescription, DamageSource, getChampionAbilityStaticName } from '@lolcalc/core/DamageSource.ts';
import { GameAbilityId } from '@lolcalc/core/GameAbilityId.ts';
import { useChampionSpecific } from '@lolcalc/core/specifics/championLoader.ts';
import { championKnownVariables } from '@lolcalc/core/specifics/index.ts';
import { CHAMPIONS, useChampion } from '@lolcalc/data';
import { AbilityType } from '@lolcalc/shared';

test('staticTextOverrides and Aphelios multi-variant ability descriptions', async () => {
	const [aphelios, apheliosSpecific] = await Promise.all([useChampion('Aphelios'), useChampionSpecific('Aphelios')]);
	const q0Id = GameAbilityId.build(AbilityType.champion, 'Aphelios', 'q', 0);
	const staticQ0 = computeAbilityDescription(aphelios, q0Id, undefined, {
		replaceWithName: true,
		overrideVariables: championKnownVariables(apheliosSpecific, 'q', 0),
	});
	const staticPassive = computeAbilityDescription(aphelios, GameAbilityId.build(AbilityType.champion, 'Aphelios', 'passive', 0), undefined, {
		replaceWithName: true,
		overrideVariables: championKnownVariables(apheliosSpecific, 'passive', 0),
	});
	const staticR = computeAbilityDescription(aphelios, GameAbilityId.build(AbilityType.champion, 'Aphelios', 'r', 0), undefined, {
		replaceWithName: true,
		overrideVariables: championKnownVariables(apheliosSpecific, 'r', 0),
	});

	assert.strictEqual(getChampionAbilityStaticName(aphelios, 'q', 0, apheliosSpecific), staticQ0.name);
	assert.ok(!staticQ0.anyUnknownVariables, 'static Q[0] no unknown');
	assert.ok(!staticPassive.anyUnknownVariables, 'static passive no unknown');

	const ds = await new DamageSource({
		champion: CHAMPIONS.Aphelios,
		level: 11,
		abilityLevels: { q: 2, w: 2, e: 2, r: 2 },
		abilityVariants: { q: 0, w: 1 },
	}).await();

	const liveQ0 = ds.computed.abilities.value.q[0]!;
	assert.ok(!liveQ0.anyUnknownVariables, 'live Q[0] no unknown');
	assert.notStrictEqual(staticQ0.name, liveQ0.name);
	assert.notStrictEqual(staticQ0.tooltipExtended, liveQ0.tooltipExtended);

	/* live Q[1] matches current off-hand (w = 1) and live Q[3] is unequipped while q = 0 */
	const liveQ1 = ds.computed.abilities.value.q[1]!;
	assert.ok(!liveQ1.anyUnknownVariables, 'live Q[1] no unknown');
	assert.ok(Number.isFinite(liveQ1.variables.get('spell.ApheliosSeverumQ:TotalDamage')?.value));

	const liveQ3 = ds.computed.abilities.value.q[3]!;
	assert.ok(!liveQ3.anyUnknownVariables, 'live Q[3] no unknown');
	assert.ok(Number.isFinite(liveQ3.variables.get('spell.ApheliosInfernumQ:QWaveDamage')?.value));

	const rBonusKeys = ['CalibrumRMarkBonusDamage', 'SeverumRHealBonus', 'GravitumRBonusSlow', 'InfernumRBonusDamage', 'CrescendumRBonusMinis'] as const;
	const liveRBefore = ds.computed.abilities.value.r[0]!;
	const liveRTooltipBefore = liveRBefore.tooltip;
	assert.notStrictEqual(staticR.tooltip, liveRTooltipBefore);
	for (const key of rBonusKeys) {
		assert.ok(staticR.variables.has(key), `static R includes ${key}`);
		assert.ok(Number.isFinite(liveRBefore.variables.get(key)?.value), `live R[0] has ${key} before swapping weapon`);
	}

	ds.abilityVariantsIndexes.value.q = 3;
	const liveRAfter = ds.computed.abilities.value.r[0]!;
	assert.notStrictEqual(liveRAfter.tooltip, liveRTooltipBefore);
	for (const key of rBonusKeys) {
		assert.ok(Number.isFinite(liveRAfter.variables.get(key)?.value), `live R[0] has ${key} after swapping weapon`);
	}
});
