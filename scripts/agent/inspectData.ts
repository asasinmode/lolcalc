/**
 * Agent helper: inspect generated `@lolcalc/data` entries (items, champions, dragons, effects) in one call.
 *
 * Usage:
 *   node scripts/agent/inspectData.ts item <nameKey|id|search> [--json]
 *   node scripts/agent/inspectData.ts champ <championId|search> [p|passive|q|w|e|r] [--json]
 *   node scripts/agent/inspectData.ts dragon <dragonName> [stack|soul] [--json]
 *   node scripts/agent/inspectData.ts effect <key|search> [--json]
 */

import process from 'node:process';
import { EFFECTS, EFFECTS_STRINGTABLE, MISC, TEXT, useChampion } from '@lolcalc/data';
import type { IChampionId, IDragonName } from '@lolcalc/data/types';
import type { IChampionAbilityKey } from '@lolcalc/shared';
import { EffectObjectName } from '@lolcalc/shared';
import { ITEM_ID_TO_NAME_KEY, findItemMatches, printOutput, resolveChampionId, resolveDragonName } from './shared.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const positional = args.filter((arg) => arg !== '--json');
const [kind, query, sub] = positional;

function output(value: unknown) {
	printOutput(value, asJson);
}

function usageAndExit(message?: string): never {
	if (message) {
		console.error(`Error: ${message}\n`);
	}
	console.error(
		[
			'Usage:',
			'  node scripts/agent/inspectData.ts item <nameKey|id|search> [--json]',
			'  node scripts/agent/inspectData.ts champ <championId|search> [p|passive|q|w|e|r] [--json]',
			'  node scripts/agent/inspectData.ts dragon <dragonName> [stack|soul] [--json]',
			'  node scripts/agent/inspectData.ts effect <key|search> [--json]',
		].join('\n'),
	);
	process.exit(1);
}

if (!kind || !query) {
	usageAndExit();
}

const lowerQuery = query.toLowerCase();

if (kind === 'item') {
	const matches = findItemMatches(query);
	if (matches.length > 1) {
		output({
			matches: matches.map((item) => ({
				id: item.id,
				nameKey: ITEM_ID_TO_NAME_KEY.get(item.id),
				name: item.name,
			})),
		});
		process.exit(0);
	}

	const item = matches[0];
	if (!item) {
		usageAndExit(`Item not found: ${query}`);
	}

	output({
		id: item.id,
		nameKey: ITEM_ID_TO_NAME_KEY.get(item.id),
		name: item.name,
		gold: item.gold,
		stats: item.stats,
		dataValues: item.dataValues,
		effectAmount: item.effectAmount,
		itemCalculations: item.itemCalculations,
		text: TEXT.items[item.id as keyof typeof TEXT.items],
	});
} else if (kind === 'champ' || kind === 'champion') {
	let matchedId: IChampionId;
	try {
		matchedId = resolveChampionId(query);
	} catch (err) {
		usageAndExit((err as Error).message);
	}

	const champ = await useChampion(matchedId);
	if (sub) {
		const rawKey = sub.toLowerCase();
		const abilityKey = (rawKey === 'p' ? 'passive' : rawKey) as IChampionAbilityKey;
		const ability = champ.abilities[abilityKey];
		if (!ability) {
			usageAndExit(`Ability '${sub}' not found on ${champ.id} (expected p/passive/q/w/e/r)`);
		}
		output({
			id: champ.id,
			name: champ.name,
			abilityKey,
			variants: ability.variants,
		});
	} else {
		output({
			id: champ.id,
			key: champ.key,
			name: champ.name,
			partype: champ.partype,
			stats: champ.stats,
			abilities: Object.fromEntries(
				Object.entries(champ.abilities).map(([key, ability]) => [
					key,
					ability.variants.map((variant, index) => ({
						index,
						name: variant.name,
						objectName: variant.objectName,
						dataValues: Object.keys(variant.dataValues ?? {}),
						spellCalculations: Object.keys(variant.spellCalculations ?? {}),
					})),
				]),
			),
		});
	}
} else if (kind === 'dragon') {
	let matchedDragon: IDragonName;
	try {
		matchedDragon = resolveDragonName(query);
	} catch (err) {
		usageAndExit((err as Error).message);
	}

	const dragon = MISC.dragons[matchedDragon];
	const text = TEXT.dragons[matchedDragon];
	if (sub === 'stack' || sub === 'soul') {
		output({
			dragon: matchedDragon,
			type: sub,
			data: dragon[sub],
			text: text[sub],
		});
	} else {
		output({
			dragon: matchedDragon,
			data: dragon,
			text,
		});
	}
} else if (kind === 'effect') {
	const effectKeys = Object.keys(EFFECTS) as (keyof typeof EFFECTS)[];
	const objectNameEntries = Object.entries(EffectObjectName);
	const matchedEffectKeys = effectKeys.filter((k) => k.toLowerCase().includes(lowerQuery));
	const matchedObjectNames = objectNameEntries.filter(([k, v]) => k.toLowerCase().includes(lowerQuery) || v.toLowerCase().includes(lowerQuery));

	if (!matchedEffectKeys.length && !matchedObjectNames.length) {
		usageAndExit(`Effect not found: ${query}`);
	}

	const exactEffect = matchedEffectKeys.find((k) => k.toLowerCase() === lowerQuery);
	output({
		effects: exactEffect ? { [exactEffect]: EFFECTS[exactEffect] } : Object.fromEntries(matchedEffectKeys.map((k) => [k, EFFECTS[k]])),
		effectObjectNames: Object.fromEntries(matchedObjectNames),
		stringtable: Object.fromEntries(matchedObjectNames.filter(([, v]) => v in EFFECTS_STRINGTABLE).map(([, v]) => [v, EFFECTS_STRINGTABLE[v as keyof typeof EFFECTS_STRINGTABLE]])),
	});
} else {
	usageAndExit(`Unknown kind '${kind}' (expected item | champ | dragon | effect)`);
}
