/**
 * Agent helper: parse a lolcalc URL (`?v=1&src=...&tgt=...`) into live `DamageSource` instances and inspect results.
 *
 * Usage:
 *   node scripts/agent/evalUrl.ts "<url-or-query>" [options]
 *
 * Options:
 *   --only <list>   Comma-separated sections to print (default: summary,stats,basicAttack,abilities,items,dragon)
 *                   Available: summary, stats, statsAll, damageIO, basicAttack, abilities, items, dragon, effects, target
 *   --pick <paths>  Comma-separated dot-paths on `{ source, target }` (repeatable), e.g. `source.damageIOVars.value.dealt`
 *   --src <index>   Source index to evaluate (default: 0)
 *   --tgt <index>   Target index to evaluate (default: 0)
 *   --json          Output JSON instead of `util.inspect`
 *
 * Can also be imported in one-off scripts:
 *   `import { loadUrlState } from './scripts/agent/evalUrl.ts'`
 */

import nodePath from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { DamageSource } from '@lolcalc/core/DamageSource.ts';
import { applyEffectsFromTo } from '@lolcalc/core/specifics/effect.ts';
import { computed } from 'vue';
import { formatAbilities, formatItems, formatVariableMap, getByDotPath, printOutput, splitComma, summarizeSource } from './shared.ts';

export interface ILoadedUrlState {
	sources: DamageSource[];
	targets: DamageSource[];
	getPair(srcIndex?: number, tgtIndex?: number): Promise<{ source: DamageSource; target: DamageSource }>;
}

function parseSearchParams(input: string): URLSearchParams {
	const trimmed = input.trim();
	if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
		return new URL(trimmed).searchParams;
	}
	if (trimmed.startsWith('?')) {
		return new URLSearchParams(trimmed.slice(1));
	}
	if (trimmed.includes('src=') || trimmed.includes('tgt=')) {
		return new URLSearchParams(trimmed);
	}
	const params = new URLSearchParams();
	params.set('src', trimmed);
	return params;
}

async function waitForEffects(ds: DamageSource) {
	// Resolve any async champion loads attached to applied effects (e.g. Amumu passive / champion debuffs)
	await Promise.all(
		ds.appliedEffects.value.map(async (effect) => {
			if (effect.champion.value instanceof Promise) {
				await effect.champion.value;
			}
		}),
	);
}

function parseSources(params: URLSearchParams, key: 'src' | 'tgt', sourcesTargetsRef: NonNullable<DamageSource['sourcesTargetsRef']>): DamageSource[] {
	const rawList = params.getAll(key);
	if (!rawList.length) {
		return [new DamageSource(undefined, undefined, undefined, sourcesTargetsRef)];
	}
	return rawList.map((data) => DamageSource.fromStringifiedData(data, sourcesTargetsRef));
}

function wireEffectSources(list: DamageSource[], sources: DamageSource[], targets: DamageSource[]): void {
	for (const ds of list) {
		if (!ds.fromStringifiedEffectSources?.length) {
			continue;
		}
		for (let i = 0; i < ds.appliedEffects.value.length; i++) {
			const refStr = ds.fromStringifiedEffectSources[i];
			if (!refStr) {
				continue;
			}
			const group = refStr[0] === 's' ? sources : targets;
			const index = Number.parseInt(refStr.slice(1));
			if (!Number.isNaN(index)) {
				ds.appliedEffects.value[i]!.source.value = group[index];
			}
		}
	}
}

/**
 * Reconstructs all `src` and `tgt` `DamageSource` instances from a lolcalc URL/query string,
 * resolves async champion & effect loads, and returns a `getPair(srcIdx, tgtIdx)` helper that
 * mirrors the results table's evaluation (`isResultsCopy = true` + `applyEffectsFromTo`).
 */
export async function loadUrlState(urlOrQuery: string): Promise<ILoadedUrlState> {
	const params = parseSearchParams(urlOrQuery);
	const sources: DamageSource[] = [];
	const targets: DamageSource[] = [];
	const sourcesTargetsRef: NonNullable<DamageSource['sourcesTargetsRef']> = [
		[computed(() => sources.map((s) => s.id)), computed(() => sources)],
		[computed(() => targets.map((t) => t.id)), computed(() => targets)],
	];

	sources.push(...parseSources(params, 'src', sourcesTargetsRef));
	targets.push(...parseSources(params, 'tgt', sourcesTargetsRef));

	wireEffectSources(sources, sources, targets);
	wireEffectSources(targets, sources, targets);

	await Promise.all([...sources, ...targets].map((ds) => ds.await()));
	await Promise.all([...sources, ...targets].map((ds) => waitForEffects(ds)));

	return {
		sources,
		targets,
		async getPair(srcIndex = 0, tgtIndex = 0) {
			const baseSource = sources[srcIndex];
			const baseTarget = targets[tgtIndex];
			if (!baseSource) {
				throw new Error(`Source index ${srcIndex} out of bounds (have ${sources.length})`);
			}
			if (!baseTarget) {
				throw new Error(`Target index ${tgtIndex} out of bounds (have ${targets.length})`);
			}

			const source = baseSource.clone();
			const target = baseTarget.clone();
			source.isResultsCopy = true;
			target.isResultsCopy = true;
			await Promise.all([source.await(), target.await()]);
			applyEffectsFromTo(source, target);
			await Promise.all([waitForEffects(source), waitForEffects(target)]);
			target.calculationDamageTarget.value = source;
			source.calculationDamageTarget.value = target;
			return { source, target };
		},
	};
}

const DEFAULT_SECTIONS = ['summary', 'stats', 'basicAttack', 'abilities', 'items', 'dragon'];

async function main() {
	const args = process.argv.slice(2);
	let urlArg: string | undefined;
	let onlySections: string[] | undefined;
	const pickPaths: string[] = [];
	let srcIndex = 0;
	let tgtIndex = 0;
	let asJson = false;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!;
		if (arg === '--only') {
			onlySections = splitComma(args[++i]);
		} else if (arg === '--pick') {
			pickPaths.push(...splitComma(args[++i]));
		} else if (arg === '--src') {
			srcIndex = Number.parseInt(args[++i] ?? '0');
		} else if (arg === '--tgt') {
			tgtIndex = Number.parseInt(args[++i] ?? '0');
		} else if (arg === '--json') {
			asJson = true;
		} else if (!arg.startsWith('--') && !urlArg) {
			urlArg = arg;
		}
	}

	if (!urlArg) {
		console.error(
			['Usage: node scripts/agent/evalUrl.ts "<url-or-query>" [--only sections] [--pick paths] [--src 0] [--tgt 0] [--json]', 'Sections: summary, stats, statsAll, damageIO, basicAttack, abilities, items, dragon, effects, target'].join(
				'\n',
			),
		);
		process.exit(1);
	}

	const state = await loadUrlState(urlArg);
	const pair = await state.getPair(srcIndex, tgtIndex);
	const { source, target } = pair;

	const result: Record<string, unknown> = {};

	if (pickPaths.length) {
		for (const path of pickPaths) {
			result[path] = getByDotPath(pair, path);
		}
	}

	const sections = onlySections ?? (pickPaths.length ? [] : DEFAULT_SECTIONS);
	for (const section of sections) {
		switch (section) {
			case 'summary': {
				result.summary = {
					source: summarizeSource(source),
					target: summarizeSource(target),
				};
				break;
			}
			case 'stats': {
				result.stats = source.stats.value.total;
				break;
			}
			case 'statsAll': {
				result.statsAll = source.stats.value;
				break;
			}
			case 'damageIO': {
				result.damageIO = {
					sourceDealt: source.damageIOVars.value.dealt,
					sourceTracking: source.damageIOVars.value.tracking,
					targetTaken: target.damageIOVars.value.taken,
				};
				break;
			}
			case 'basicAttack': {
				const ba = source.basicAttackVars.value;
				result.basicAttack = {
					raw: ba.raw,
					normal: ba.normal,
					crit: ba.crit,
					average: ba.average,
					onHit: ba.onHit,
				};
				break;
			}
			case 'abilities': {
				result.abilities = formatAbilities(source);
				break;
			}
			case 'items': {
				result.items = formatItems(source);
				break;
			}
			case 'dragon': {
				const soul = source.computed.dragonSoulAbility.value;
				result.dragon = soul
					? {
							title: soul.title,
							variables: formatVariableMap(soul.variables),
						}
					: null;
				break;
			}
			case 'effects': {
				result.effects = {
					source: source.appliedEffects.value.map((e) => ({ id: e.abilityId.id, data: e.data.value })),
					target: target.appliedEffects.value.map((e) => ({ id: e.abilityId.id, data: e.data.value })),
				};
				break;
			}
			case 'target': {
				result.target = {
					summary: summarizeSource(target),
					stats: target.stats.value.total,
					taken: target.damageIOVars.value.taken,
				};
				break;
			}
			default: {
				console.warn(`Unknown section '${section}'`);
			}
		}
	}

	printOutput(result, asJson);
}

if (process.argv[1] && pathToFileURL(nodePath.resolve(process.argv[1])).href === import.meta.url) {
	await main();
}
