import util from 'node:util';
import type { DamageSource } from '@lolcalc/core/DamageSource.ts';
import type { IReplacedGameVariable } from '@lolcalc/core/variables/game.ts';
import { CHAMPIONS, ITEMS, MISC } from '@lolcalc/data';
import type { IChampionId, IDragonName, IItem } from '@lolcalc/data/types';
import { ITEM_NAME_TO_ID } from '@lolcalc/shared';

const ITEM_NAME_ENTRIES = Object.entries(ITEM_NAME_TO_ID);
const ITEM_NAME_TO_ID_LOWER = new Map(ITEM_NAME_ENTRIES.map(([key, id]) => [key.toLowerCase(), id]));
export const ITEM_ID_TO_NAME_KEY = new Map<string, string>(ITEM_NAME_ENTRIES.map(([key, id]) => [id, key]));

export function splitComma(value: string | undefined): string[] {
	return (value ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

export function printOutput(value: unknown, asJson: boolean): void {
	if (asJson) {
		console.log(JSON.stringify(value, null, 2));
	} else {
		console.log(util.inspect(value, { depth: 8, colors: false, maxArrayLength: 100 }));
	}
}

export function getByDotPath(root: unknown, path: string): unknown {
	let current: unknown = root;
	for (const segment of path.split('.')) {
		if (current === null || current === undefined) {
			return undefined;
		}
		if (current instanceof Map) {
			current = current.get(segment);
		} else {
			current = (current as Record<string, unknown>)[segment];
		}
	}
	return current;
}

export function formatVariable(variable: IReplacedGameVariable) {
	if (typeof variable.value === 'number') {
		return {
			base: variable.baseValue,
			value: variable.value,
			floor: Math.floor(variable.value),
			round: Math.round(variable.value),
			type: variable.meta?.type,
		};
	}
	return {
		base: variable.baseValue,
		value: variable.value,
		type: variable.meta?.type,
	};
}

export function formatVariableMap(variables: Map<string, IReplacedGameVariable>) {
	return Object.fromEntries(Array.from(variables.entries()).map(([k, v]) => [v.actualName && v.actualName !== k ? `${v.actualName} (${k})` : k, formatVariable(v)]));
}

export function formatAbilities(ds: DamageSource) {
	return Object.fromEntries(
		Object.entries(ds.computed.abilities.value).map(([key, variants]) => [
			key,
			variants.map((variant, index) => ({
				variant: index,
				name: variant.name,
				variables: formatVariableMap(variant.variables),
			})),
		]),
	);
}

export function formatItems(ds: DamageSource) {
	return ds.computed.items.value.filter(Boolean).map((item) => ({
		id: item!.item.id,
		name: item!.item.name,
		variables: formatVariableMap(item!.variables),
	}));
}

export function summarizeSource(ds: DamageSource) {
	return {
		champion: ds.champion.value?.id ?? '(none)',
		level: ds.level.value,
		roleQuest: ds.roleQuest.value,
		currentHealth: ds.currentHealth.value,
		maxHealth: ds.maxHealth.value,
		rawMaxHealth: ds.stats.value.total.hp,
		currentAbilityResource: ds.currentAbilityResource.value,
		items: ds.items.value.filter(Boolean).map((item) => `${item!.name} (${item!.id})`),
		shards: ds.runes.value.shards,
		dragonStacks: ds.dragonStacks.value.filter(Boolean),
		dragonSoul: ds.dragonSoul.value,
		abilityLevels: ds.abilityLevels.value,
		internalData: ds.internalData.value,
		internalItemData: ds.internalItemData.value,
		internalDragonData: ds.internalDragonData.value,
		appliedEffects: ds.appliedEffects.value.map((effect) => ({ id: effect.abilityId.id, data: effect.data.value })),
	};
}

export function resolveChampionId(query: string): IChampionId {
	const lower = query.toLowerCase();
	const ids = Object.keys(CHAMPIONS) as IChampionId[];
	const match = ids.find((id) => id.toLowerCase() === lower) ?? ids.find((id) => CHAMPIONS[id].name.toLowerCase() === lower) ?? ids.find((id) => id.toLowerCase().includes(lower) || CHAMPIONS[id].name.toLowerCase().includes(lower));
	if (!match) {
		throw new Error(`Champion not found: "${query}"`);
	}
	return match;
}

export function resolveDragonName(query: string): IDragonName {
	const lower = query.toLowerCase();
	const names = Object.keys(MISC.dragons) as IDragonName[];
	const match = names.find((name) => name.toLowerCase() === lower) ?? names.find((name) => name.toLowerCase().includes(lower));
	if (!match) {
		throw new Error(`Dragon not found: "${query}" (available: ${names.join(', ')})`);
	}
	return match;
}

export function findItemMatches(query: string): IItem[] {
	if (ITEMS[query]) {
		return [ITEMS[query]];
	}
	const lower = query.toLowerCase();
	const byKeyId = ITEM_NAME_TO_ID_LOWER.get(lower);
	if (byKeyId && ITEMS[byKeyId]) {
		return [ITEMS[byKeyId]];
	}
	const exactName = Object.values(ITEMS).find((item) => item.name.toLowerCase() === lower);
	if (exactName) {
		return [exactName];
	}
	const nameMatches = Object.values(ITEMS).filter((item) => item.name.toLowerCase().includes(lower));
	if (nameMatches.length) {
		return nameMatches;
	}
	const words = lower
		.replaceAll(/[^a-z ]/g, '')
		.split(' ')
		.filter(Boolean);
	if (!words.length) {
		return [];
	}
	return Object.values(ITEMS).filter((item) => words.every((word) => item.searchString.includes(word)));
}

export function resolveItem(query: string): IItem {
	const matches = findItemMatches(query);
	if (matches.length === 1) {
		return matches[0]!;
	}
	if (matches.length > 1) {
		throw new Error(`Ambiguous item "${query}" (matched: ${matches.map((m) => `${m.name} (${m.id})`).join(', ')})`);
	}
	throw new Error(`Item not found: "${query}"`);
}
