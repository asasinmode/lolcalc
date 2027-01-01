import type { ITextData, TEffects } from '@lolcalc/data';
import { CHAMPION_KEY_TO_ID, CHAMPIONS, EFFECTS, EFFECTS_STRINGTABLE, getLoadedChampion, ICON_COOLDOWN_IMG, ITEMS, MISC, RUNE_SLOT_NAME_TO_NUMBER, RUNES, STAT_ICON, TEXT, useChampion } from '@lolcalc/data';
import { ITEM_STAT_META, SHAPESHIFTING_CHAMPION_IDS } from '@lolcalc/data/meta.ts';
import type { IChampion, IChampionAbility, IChampionAbilityVariant, IChampionId, IChampionRunes, IDragonName, IItem, IItemStat, IListedChampion, IRunePathName, IRuneShardSlotName, IRuneSlotName } from '@lolcalc/data/types';
import type {
	IAdaptiveForceStatRv,
	IChampionAbilityKey,
	IChampionStatName,
	IEffectOntoTargetVars,
	IDamageIOVars,
	INonPassiveAbilityKey,
	IStatsCalculationDebuffs,
	IStatsCalculationEffectVars,
	IStatsCalculationPipeline,
	IStatsCalculationResult,
	IStatsCalculationVariables,
	IVariableModifyMeta,
	IBasicAttackVars,
} from '@lolcalc/shared';
import {
	AbilityType,
	ALL_CHAMPION_ABILITY_KEYS,
	NON_PASSIVE_ABILITY_KEYS,
	ALL_CHAMPION_STATS,
	CHAMPION_STAT_META,
	EFFECT_STRINGIFY_ID_TO_OBJECT_NAME,
	EFFECT_STRINGIFY_IDS,
	EffectObjectName,
	RANGED_ONLY_ITEMS,
	UPGRADED_SUPPORT_ITEMS,
	VariableType,
} from '@lolcalc/shared';
import type { IChampionRole } from '@lolcalc/shared/types';
import { roundNumber } from '@lolcalc/shared/utils.ts';
import type { ComputedRef, MaybeRefOrGetter, Ref, ShallowRef, UnwrapRef, WatchHandle } from 'vue';
import { computed, markRaw, nextTick, ref, shallowRef, toRaw, triggerRef, watch } from 'vue';
import { calculateChampionStats, isMasterworkSlot } from './calculate/championStats.ts';
import { sourceDamageBasicAttackVars, calculateEffectsOntoTargetVars, sourceDamageIOVars } from './calculate/damage.ts';
import { cooldownReductionPercentageFromHaste } from './calculate/util.ts';
import type { IChampionAbilityId, IEffectAbilityId } from './GameAbilityId';
import { GameAbilityId } from './GameAbilityId.ts';
import type { IGameImageData } from './misc.ts';
import { gameAbilityImage, replaceGameIcons } from './misc.ts';
import type { IChampionInternalDataMap, IChampionSpecific, IStaticTextOverride } from './specifics/champion';
import { getLoadedChampionSpecific, hasLoadedChampionSpecific, useChampionSpecific } from './specifics/championLoader.ts';
import { getDragonSpecific } from './specifics/dragon.ts';
import type { IEffectSpecific, IHypotheticalEffectSpecifics } from './specifics/effect';
import { EFFECT_SPECIFICS, effectsApplicableToSelf, effectsAppliedBy } from './specifics/effect.ts';
import type { IEffectDataOf, IVariableValueResult } from './specifics/index';
import { calculateDynamicVariables, championKnownVariables, GLOBAL_MODIFY_VARIABLE_FNS, GLOBAL_MODIFY_VARIABLE_FNS_ENTRIES, specificKnownVariables } from './specifics/index.ts';
import type { IRuntimeItemSpecific } from './specifics/item';
import { consumeItemComponents, getItemSpecific, itemBuyability } from './specifics/item.ts';
import type { IHypotheticalRuneSpecifics } from './specifics/rune';
import { RUNE_SPECIFICS, runesEmpty, runesInvalid, runeShardsInvalid } from './specifics/rune.ts';
import type { IDynamicVariables, IExtractedTooltipToken, IModifyVariableFunction, IReplacedGameVariable, IReplaceGameVariablesOptions, IReplaceGameVariablesRV } from './variables/game.ts';
import { championAbilityVariableValue, evaluateTooltipTokens, extractTooltipTokensFromTexts, itemVariableValue, replaceGameVariables } from './variables/game.ts';
import type { IReplaceStringtableVariablesRV } from './variables/stringtable.ts';
import { hasDynamicStringtablePlaceholder, replaceStringtableVariables } from './variables/stringtable.ts';

/* key arrays used for stringifying and parsing properties */
const ROLE_QUEST_KEYS = Object.keys(TEXT.roleQuests) as IChampionRole[];
const DRAGON_KEYS = Object.keys(TEXT.dragons) as IDragonName[];
const RUNE_PATH_KEYS = Object.keys(RUNES.paths) as IRunePathName[];
const RUNE_PATH_SLOT_OPTION_KEYS = Object.fromEntries(RUNE_PATH_KEYS.map((path) => [path, RUNES.paths[path].slots.map((slot) => Object.keys(slot) as IRuneSlotName[])])) as Record<IRunePathName, IRuneSlotName[][]>;
const RUNE_SHARD_SLOTS = (Object.entries(RUNES.shards) as [IRuneShardSlotName, Record<string, unknown>][]).map(([slotKey, slot]) => [slotKey, Object.keys(slot)] as const);
const RUNE_SHARD_OPTION_KEYS = Object.fromEntries(RUNE_SHARD_SLOTS) as Record<IRuneShardSlotName, string[]>;

const ALL_RUNE_SHARD_SLOTS: IRuneShardSlotName[] = ['offensive', 'flex', 'defensive'];
/** for returning throughout DamageSource without creating new objects */
const EMPTY_DYNAMIC_VARIABLES: IDynamicVariables = {};
/** for returning throughout DamageSource without creating new objects */
const EMPTY_MODIFY_VARIABLE_FUNCTIONS: IDamageSourceModifyVariableFunctions = {};
const ITEM_COOLDOWN_REGEX = /\{\{ ?Item_Cooldown ?\}\}/g;

export type IDamageSource<T extends IChampionId | undefined = undefined> = InstanceType<typeof DamageSource<T>>;

export interface IOverrides<Id extends IChampionId | undefined = undefined> {
	champion?: UnwrapRef<IDamageSource['listedChampion']>;
	level?: UnwrapRef<IDamageSource['level']>;
	items?: UnwrapRef<IDamageSource['items']>;
	runes?: Partial<UnwrapRef<IDamageSource['runes']>>;
	abilityLevels?: Partial<UnwrapRef<IDamageSource['abilityLevels']>>;
	abilityVariants?: Partial<UnwrapRef<IDamageSource['abilityVariantsIndexes']>>;
	currentHealth?: UnwrapRef<IDamageSource['currentHealth']>;
	currentAbilityResource?: UnwrapRef<IDamageSource['currentAbilityResource']>;
	dragonStacks?: UnwrapRef<IDamageSource['dragonStacks']>;
	dragonSoul?: UnwrapRef<IDamageSource['dragonSoul']>;
	roleQuest?: UnwrapRef<IDamageSource['roleQuest']>;
	internalData?: UnwrapRef<IDamageSource<Id>['internalData']>;
	internalItemData?: UnwrapRef<IDamageSource<Id>['internalItemData']>;
	internalDragonData?: UnwrapRef<IDamageSource<Id>['internalDragonData']>;
	appliedEffects?: IDamageSourceEffect<IEffectAbilityId<any>>[];
	/** used in **tests only** to override `this.champion.value` with fixtured data. Is kept for the lifetime of the damage source (in overrides), so if a test were to change a source's champion, this would have to be handled too */
	_testChampion?: Partial<Omit<IChampion, 'abilities'>> & {
		abilities?: Partial<Record<IChampionAbilityKey, Omit<IChampionAbility, 'variants'> & { variants: (Omit<IChampionAbilityVariant, 'image'> & { image?: IChampionAbilityVariant['image'] })[] }>>;
	};
}

let damageSourcesCount = 0;
let hueIncrement = 0;

export class DamageSource<Id extends IChampionId | undefined = any> {
	/** a stringified number (that's > 0) or a string `results-copy` */
	id: string;
	color: string;
	isResultsCopy: boolean;
	/** @internal basically `isResultsCopy` but readonly (while some tests or scripts modify `isResultsCopy`). Used for deciding what types of refs to create the DamageSource properties as */
	readonly _nonReactive: boolean;
	/** @internal cache-invalidation revision counter bumped on state mutations (`NonReactiveRef` writes and mutating methods) so `NonReactiveComputed` getters know when to recompute */
	_rev = 0;
	/** @internal optional seeded stats from an unmodified scoreboard `DamageSource` on `isResultsCopy` clones */
	_seededStats?: IStatsCalculationResult;
	_seededFormattedStatTotals?: Record<IChampionStatName, number>;
	_seededStatsRev = -1;
	listedChampion: ShallowRef<IListedChampion | undefined>;
	champion: ShallowRef<IChampion | undefined>;

	level: Ref<number>;
	maxLevel: ComputedRef<number>;

	stats: ComputedRef<IStatsCalculationResult>;
	isRanged: ComputedRef<boolean | undefined>;
	/** variables of effects applied onto the damage target, like slow applied onto target from this damage source's hextech soul */
	effectsOntoTargetVars: ComputedRef<IEffectOntoTargetVars>;
	damageIOVars: ComputedRef<IDamageIOVars>;
	basicAttackVars: ComputedRef<IBasicAttackVars>;

	runes: Ref<IChampionRunes>;
	runePathsEmpty: ComputedRef<boolean>;
	runeShardsInvalid: ComputedRef<boolean>;
	runesInvalid: ComputedRef<boolean>;

	/** can go up to `maxHealth` which is ceiled, so when used in calculations should be `Math.min(stats.value.total.hp, value)` */
	currentHealth: Ref<number>;
	/**
	 * intended to be used only for displaying the value in ui, for actual max health use `stats.value.total.hp`
	 * it's ceiled on purpose as that's what the game does, which also results in stuff like `2773.000001` showing up as `2774` (16.9.1 Ahri test)
	 */
	maxHealth: ComputedRef<number>;
	currentAbilityResource: Ref<number>;
	abilityResourceName: ComputedRef<string>;
	maxAbilityResource: ComputedRef<number>;
	hasMana: ComputedRef<boolean>;

	items: Ref<(IItem | undefined)[]>;
	itemsUndoSnapshots: Ref<(IItem | undefined)[][]>;

	abilityLevels: Ref<Record<INonPassiveAbilityKey, number>>;
	maxAbilityLevels: ComputedRef<Record<INonPassiveAbilityKey, number>>;

	abilityVariantsIndexes: Ref<Record<IChampionAbilityKey, number>>;
	allAbilityVariants: ComputedRef<[IChampionAbilityVariant, IChampionAbilityKey, variantIndex: number][]>;

	dragonStacks: Ref<(IDragonName | undefined)[]>;
	dragonSoul: Ref<IDragonName | undefined>;
	/**
	 * 0 - stacks valid
	 * 1 - more than 1 type repeated, i.e infernal, infernal, cloud, cloud
	 * 2 - 4 different stacks (only 3 are possible), i.e infernal, cloud, ocean, mountain
	 */
	dragonStacksInvalid: ComputedRef<0 | 1 | 2>;
	dragonSoulInvalid: ComputedRef<boolean>;

	roleQuest: Ref<IChampionRole | undefined>;

	anythingFilled: ComputedRef<boolean>;

	isLoading: ComputedRef<boolean>;

	stringifiedData: ComputedRef<string>;
	championSpecific: ComputedRef<IChampionSpecific>;
	abilityVariantsCDR: ComputedRef<Record<INonPassiveAbilityKey, (number | undefined)[]>>;
	computed: IDamageSourceComputed;
	effectsAppliedToTarget: ComputedRef<ReturnType<typeof effectsAppliedBy>>;
	effectsApplicableToSelf: ComputedRef<ReturnType<typeof effectsApplicableToSelf>>;
	/** the specifics' hooks grouped by phase */
	calculateStatsHooks: ComputedRef<{
		[K in keyof ICalculateChampionStatsHookSource]?: NonNullable<ICalculateChampionStatsHookSource[K]>['handler'][];
	}>;
	effectOntoTargetVarsHooks: ComputedRef<IEffectOntoTargetVarsHook[]>;
	damageIOVarsHooks: ComputedRef<IDamageIOVarsHook[]>;
	basicAttackHooks: ComputedRef<IBasicAttackVarsHook[]>;
	modifyVariableFunctions: ComputedRef<IDamageSourceModifyVariableFunctions>;
	/** same as `DamageSource.modifyVariableFunctions` but for use for effect variables. Main difference is `GLOBAL_MODIFY_VARIABLE_FNS_ENTRIES` being passed `this` instead of `this.calculationDamageTarget` for self-targeting types (tenacity/slow resist), while damage types still target `this.calculationDamageTarget` */
	effectVariablesModifyFunctions: ComputedRef<IDamageSourceModifyVariableFunctions>;

	/**
	 * any data the champion needs for their abilities, keys prefixed with `_` will not be stringified
	 *
	 * when stringifying, only the values are saved, something like
	 * `{ "masterworkItemSlot": 0, "passiveUpgradedAllies": 0 }`
	 * turns into `0|0` which when restoring is parsed into array `[0, 0]`
	 * then when creating, the `this.champion` watch checks if `this.fromStringifiedData` is `true` and if so, it will run the `setupData` function with no values, then extract the keys of the returned object, set the properties one by one taking them from the array and setting their values then run the setup function again to validate/clamp the values restored from original array
	 *   1. champion is selected, `this.internalData.value = championSpecific?.setupData(this)`
	 *   2. data is stringified, `Object.values(this.internalData.value).join('*')`
	 *   3. data is restored, `const rawValues = rawInternalData.split('*')`, then every value is converted into a number or set undefined if invalid
	 *   4. champion watch handles parsing back to object
	 */
	internalData: Ref<TDamageSourceInternalData<Id>>;
	/* object containing the internal data of champion items, similar to `internalData` but untyped */
	internalItemData: Ref<any>;
	/* object containing the internal data dragon soul/stacks, same as `internalItemData` */
	internalDragonData: Ref<any>;
	/* object containing the internal data of applied effects, like item passives or champion abilities */
	appliedEffects: Ref<IDamageSourceEffect<IEffectAbilityId>[]>;

	watchHandles: WatchHandle[];

	calculationDamageTarget: ShallowRef<DamageSource | undefined>;

	/**
	 * set to the values of the `this.internalData.value` being restored when parsing back from stringified
	 * if not `undefined`, the champion watch will assume the `DamageSource` is being restored and handle it specially
	 */
	fromStringifiedInternalData: any[] | undefined;
	/**
	 * one time use when restoring with `fromStringifiedData`, without it the maxHealth/abilityResource watcher will run and override the restored values after loading the champion
	 */
	hpAbilityResourceOverridesOnFirstChampLoad?: { hp?: number; abilityResource?: number };
	/** one time use when restoring with `fromStringifiedData`. Contains stringified applied effect sources (`[s|t]${number}`) for usage after all sources/targets have been restored to set appliedEffects sources. Consumed (after restoring damage sources) in `useCalculatorState().restoreState` */
	fromStringifiedEffectSources?: (string | undefined)[];

	/** for stringifying effect's source inside of the app and some calculation logic like Milio passive */
	sourcesTargetsRef?: [[sourceIds: ComputedRef<string[]>, sources: ComputedRef<DamageSource[]>], [targetIds: ComputedRef<string[]>, targets: ComputedRef<DamageSource[]>]];

	constructor(
		overrides: Omit<IOverrides<Id>, 'champion'> & {
			champion?: { id: Id } & IListedChampion;
		} = {},
		cloned = false,
		/**
		 * when DamageSource is one & done cloned for results (`CalculatorResultsTable`'s `recalculateColumn`). It's intended to have source's effects applied and calculationDamageTarget set
		 * note that `this.champion.value` will be empty without it and needs to be set manually after cloning/creating with this set to `true`
		 */
		isResultsCopy = false,
		sourcesTargetsRef?: [[ComputedRef<string[]>, ComputedRef<DamageSource[]>], [ComputedRef<string[]>, ComputedRef<DamageSource[]>]],
	) {
		const hue = ((isResultsCopy ? hueIncrement : ++hueIncrement) * 137.508) % 360;
		this.isResultsCopy = isResultsCopy;
		this._nonReactive = isResultsCopy;
		this.color = hueIncrement === 1 ? 'oklch(0.7677 0.1407 234.19)' : hueIncrement === 2 ? 'oklch(0.6489 0.237 26.97)' : `oklch(0.7 0.15 ${hue.toFixed(4)})`;

		this.sourcesTargetsRef = sourcesTargetsRef;

		if (!isResultsCopy) {
			damageSourcesCount += 1;
			this.id = damageSourcesCount.toString();
		} else {
			this.id = 'results-copy';
		}

		this.listedChampion = this._createShallowRef(overrides.champion);
		this.champion = this._createShallowRef();
		this.level = this._createRef(overrides.level ?? 1);
		this.items = this._createRef(Array.from({ length: 7 }, (_, i) => overrides.items?.[i]));
		this.itemsUndoSnapshots = this._createRef<(IItem | undefined)[][]>([]);
		this.runes = this._createRef<IChampionRunes>({
			paths: {
				primary: 'Precision',
				primarySlots: [],
				secondary: undefined,
				secondarySlots: [],
				...overrides.runes?.paths,
			},
			shards: {
				offensive: undefined,
				flex: undefined,
				defensive: undefined,
				...overrides.runes?.shards,
			},
		});
		this.currentHealth = this._createRef(overrides.currentHealth ?? 0);
		this.currentAbilityResource = this._createRef(overrides.currentAbilityResource ?? 0);
		this.abilityLevels = this._createRef({ q: 0, w: 0, e: 0, r: 0, ...overrides.abilityLevels });
		this.abilityVariantsIndexes = this._createRef({
			passive: 0,
			q: 0,
			w: 0,
			e: 0,
			r: 0,
			...overrides.abilityVariants,
		});
		this.dragonStacks = this._createRef(overrides.dragonStacks ? (isResultsCopy ? toRaw(overrides.dragonStacks) : overrides.dragonStacks) : Array.from({ length: 4 }));
		this.dragonSoul = this._createRef(overrides.dragonSoul);
		this.roleQuest = this._createRef(overrides.roleQuest);
		/* expected to be overriden by freshly setup data in `this.champion` watch below. Immediate watchers must be careful not to update the internalData as that might happen before it's replaced. This would result in modifying the overrides' object instead. Could be guarded against by `{...shallow copy}` here but for now, just make watchers that dont do it lol */
		this.internalData = this._createRef<any>(overrides.internalData ? (isResultsCopy ? toRaw(overrides.internalData) : overrides.internalData) : {});
		this.internalItemData = this._createRef(overrides.internalItemData ? (isResultsCopy ? toRaw(overrides.internalItemData) : overrides.internalItemData) : {});
		this.internalDragonData = this._createRef(overrides.internalDragonData ? (isResultsCopy ? toRaw(overrides.internalDragonData) : overrides.internalDragonData) : {});
		this.appliedEffects = this._createRef<IDamageSourceEffect<IEffectAbilityId>[]>([]);
		/** set in results on a duplicate of the underlying source to the configured target */
		this.calculationDamageTarget = this._createShallowRef();
		this.fromStringifiedInternalData = undefined;

		this.maxLevel = this._createComputed((): number => (this.roleQuest.value === 'top' ? 20 : 18));
		this.stats = this._createComputed((): IStatsCalculationResult => {
			if (this._seededStats && this._seededStatsRev === this._rev) {
				return this._seededStats;
			}
			return calculateChampionStats(this);
		});
		this.isRanged = this._createComputed((): boolean | undefined => this.stats.value.isRanged);
		this.effectsOntoTargetVars = this._createComputed((): IEffectOntoTargetVars => calculateEffectsOntoTargetVars(this));
		this.damageIOVars = this._createComputed((): IDamageIOVars => sourceDamageIOVars(this));
		this.basicAttackVars = this._createComputed((): IBasicAttackVars => sourceDamageBasicAttackVars(this));

		this.runePathsEmpty = this._createComputed((): boolean => runesEmpty(this.runes.value));
		this.runeShardsInvalid = this._createComputed((): boolean => runeShardsInvalid(this.runes.value.shards));
		this.runesInvalid = this._createComputed((): boolean => runesInvalid(this.runes.value, this.runePathsEmpty.value));

		this.maxHealth = this._createComputed((): number => Math.ceil(this.stats.value.total.hp ?? 0));
		this.abilityResourceName = this._createComputed((): string => (this.champion.value ? this.champion.value?.partype.toLowerCase() || '<unknown>' : 'mana'));
		this.maxAbilityResource = this._createComputed((): number => Math.floor(this.stats.value?.variables.settMaxGrit ?? this.stats.value?.total.mana ?? 0));
		this.hasMana = this._createComputed((): boolean => this.abilityResourceName.value === 'mana');

		this.maxAbilityLevels = this._createComputed(
			(): Record<INonPassiveAbilityKey, number> =>
				Object.fromEntries(Object.keys(this.abilityLevels.value).map((key) => [key as INonPassiveAbilityKey, this.champion.value?.abilities[key as IChampionAbilityKey]?.maxLevel ?? 5])) as Record<INonPassiveAbilityKey, number>,
		);
		this.allAbilityVariants = this._createComputed(() => allChampionAbilitiesVariants(this.champion.value));

		this.dragonStacksInvalid = this._createComputed((): 0 | 1 | 2 => {
			const counts: [IDragonName, number][] = [];
			for (const dragon of this.dragonStacks.value) {
				if (dragon) {
					const count = counts.find((c) => c[0] === dragon);
					if (count) {
						count[1] += 1;
					} else {
						counts.push([dragon, 1]);
					}
				}
			}
			return counts.length > 3 ? 2 : counts.filter((c) => c[1] >= 2).length > 1 ? 1 : 0;
		});
		this.dragonSoulInvalid = this._createComputed((): boolean => (this.dragonSoul.value ? this.dragonStacks.value.filter(Boolean).length < 4 || this.dragonStacks.value.filter((stack) => stack === this.dragonSoul.value).length < 2 : false));

		this.anythingFilled = this._createComputed((): boolean => {
			return Boolean(
				this.listedChampion.value ||
				this.level.value !== 1 ||
				this.items.value.some(Boolean) ||
				!this.runePathsEmpty.value ||
				this.dragonStacks.value.some(Boolean) ||
				this.dragonSoul.value ||
				this.roleQuest.value ||
				this.computed.effects.value.some((effect) => effect.isActive.value),
			);
		});

		this.isLoading = this._createComputed((): boolean => {
			if (this.listedChampion.value && (this.champion.value?.id !== this.listedChampion.value.id || !hasLoadedChampionSpecific(this.listedChampion.value.id))) {
				return true;
			}
			return this.appliedEffects.value.some((effect) => effect.champion.value instanceof Promise);
		});

		this.stringifiedData = this._createComputed((): string => {
			const primaryPathSlotKeys = RUNE_PATH_SLOT_OPTION_KEYS[this.runes.value.paths.primary];
			const primarySlots = Array.from({ length: 4 }, (_, i) => {
				const slotValue = this.runes.value.paths.primarySlots[i];
				return slotValue ? `${i}${primaryPathSlotKeys[i]?.indexOf(slotValue) ?? -1}` : '';
			});
			const secondaryPathSlotKeys = this.runes.value.paths.secondary ? RUNE_PATH_SLOT_OPTION_KEYS[this.runes.value.paths.secondary] : undefined;
			const secondarySlots = secondaryPathSlotKeys
				? Array.from({ length: 2 }, (_, i) => {
						const slotValue = this.runes.value.paths.secondarySlots[i];
						if (slotValue) {
							const slotIndex = RUNE_SLOT_NAME_TO_NUMBER[slotValue];
							return `${slotIndex}${secondaryPathSlotKeys[slotIndex]?.indexOf(slotValue) ?? -1}`;
						}

						return '';
					})
				: [];
			const shards = Object.entries(this.runes.value.shards)
				.map(([key, shard]) => (shard ? RUNE_SHARD_OPTION_KEYS[key as IRuneShardSlotName].indexOf(shard) : '-'))
				.join('')
				/* get rid of trailing `-` from empty rune shards */
				.replace(/-+$/, '');

			const ROUNDING_PRECISION = 7;

			const internalData =
				this.internalData.value &&
				Object.entries(this.internalData.value)
					.filter(([key]) => !key.startsWith('_'))
					.map(([, value]) => value && roundNumber(value, ROUNDING_PRECISION))
					.join('*');

			const effectsData: string[] = [];
			for (let i = 0; i < this.appliedEffects.value.length; i++) {
				const effect = this.appliedEffects.value[i]!;
				const computedEffect = this.computed.effects.value[i];
				if (!computedEffect?.isActive.value && !effect.data.value.slice(1).some(Boolean)) {
					continue;
				}
				const stringifyId = EFFECT_STRINGIFY_IDS[effect.abilityId.id];
				const data = effect.data.value.map((v) => (v === undefined ? '' : roundNumber(v, ROUNDING_PRECISION))).join('*');
				let sourceData: string | undefined;
				if (this.sourcesTargetsRef && effect.source.value) {
					let index = this.sourcesTargetsRef[0][0].value.indexOf(effect.source.value.id);
					if (~index) {
						sourceData = `s${index}`;
					} else {
						index = this.sourcesTargetsRef[1][0].value.indexOf(effect.source.value.id);
						if (~index) {
							sourceData = `t${index}`;
						} else if (effect.source.value.anythingFilled.value) {
							console.warn('[DamageSource stringifiedData] effect source not found in sourcesTargetsRef', effect, this.sourcesTargetsRef);
						}
					}
				}
				effectsData.push(`${stringifyId}*${data}${sourceData ? `o${sourceData}` : ''}`);
			}

			const data = [
				this.listedChampion.value?.key,
				this.level.value,
				this.items.value
					.map((item) => item?.id)
					.filter(Boolean)
					.join('-'),
				`${RUNE_PATH_KEYS.indexOf(this.runes.value.paths.primary)}${primarySlots.join('')}`,
				`${this.runes.value.paths.secondary ? RUNE_PATH_KEYS.indexOf(this.runes.value.paths.secondary) : ''}${secondarySlots.join('')}`,
				shards,
				roundNumber(this.currentHealth.value, 3),
				roundNumber(this.currentAbilityResource.value, 3),
				Object.values(this.abilityLevels.value)
					.map((level) => level ?? 0)
					.join(''),
				Object.values(this.abilityVariantsIndexes.value).join(''),
				this.dragonStacks.value
					.filter(Boolean)
					.map((stack) => DRAGON_KEYS.indexOf(stack!))
					.join(''),
				this.dragonSoul.value && DRAGON_KEYS.indexOf(this.dragonSoul.value),
				internalData?.length ? internalData : undefined,
				Object.entries(this.internalItemData.value)
					.filter(([key, value]) => !key.startsWith('_') && value)
					.map(([key, value]) => `${key}-${value}`)
					.join('*'),
				Object.entries(this.internalDragonData.value)
					.filter(([key, value]) => !key.startsWith('_') && value)
					.map(([key, value]) => `${key}-${value}`)
					.join('*'),
				effectsData?.length ? effectsData.join('l') : undefined,
				this.roleQuest.value && ROLE_QUEST_KEYS.indexOf(this.roleQuest.value),
			];

			return data.join('_');
		});

		this.championSpecific = this._createComputed(() => this.champion.value && getLoadedChampionSpecific(this.champion.value.id)) as ComputedRef<IChampionSpecific>;

		this.abilityVariantsCDR = this._createComputed(
			(): Record<INonPassiveAbilityKey, (number | undefined)[]> =>
				Object.fromEntries(
					(['q', 'w', 'e', 'r'] as INonPassiveAbilityKey[]).map((abilityKey) => {
						if (!this.champion.value) {
							return [abilityKey, []];
						}

						const variants = this.champion.value.abilities[abilityKey].variants;
						return [
							abilityKey,
							variants.map((variant) => {
								let additionalHaste = 0;
								if (variant.isImmobilizing) {
									additionalHaste += this.stats.value.total.immobilizingHaste;
								}
								/* udyr's basic ability haste (at least from shojin) works for all abilities */
								if (abilityKey !== 'r' || this.champion.value!.id === 'Udyr') {
									additionalHaste += this.stats.value.total.basicHaste;
								} else {
									additionalHaste += this.stats.value.total.ultimateHaste;
								}
								return 1 - cooldownReductionPercentageFromHaste(this.stats.value.total.abilityHaste + additionalHaste) / 100;
							}),
						];
					}),
				) as Record<INonPassiveAbilityKey, (number | undefined)[]>,
		);

		this.computed = {
			/** the stats shown in the "panel" on extended scoreboard item & results table */
			formattedStatTotals: this._createComputed((): UnwrapRef<IDamageSourceComputed['formattedStatTotals']> => {
				if (this._seededFormattedStatTotals && this._seededStatsRev === this._rev) {
					return this._seededFormattedStatTotals;
				}
				const rv = Object.fromEntries(ALL_CHAMPION_STATS.map((statName) => [statName, formatChampionStatValue(statName, this.stats.value.total[statName as IChampionStatName])])) as UnwrapRef<IDamageSourceComputed['formattedStatTotals']>;
				return rv;
			}),
			items: this._createComputed((): (IComputedItemDescription | undefined)[] => {
				const len = this.items.value.length;
				const arr: (IComputedItemDescription | undefined)[] = [];
				for (let i = 0; i < len; i++) {
					Object.defineProperty(arr, i, {
						enumerable: true,
						configurable: true,
						get: () => this.#getItemSlotDescriptionComputed(i).value,
					});
				}
				return arr;
			}),
			itemImage: this._createComputed((): UnwrapRef<IDamageSourceComputed['itemImage']> =>
				this.items.value.map((item) => {
					if (!item) {
						return undefined;
					}
					const specific = getItemSpecific(item.id) as IRuntimeItemSpecific | undefined;
					return {
						text: specific?.imgText?.(this),
						textLabel: specific?.imgTextLabel,
						isActive: specific?.imgActive?.(this.internalItemData.value, this),
					};
				}),
			),
			masterworkItemSlotIndex: this._createComputed((): UnwrapRef<IDamageSourceComputed['masterworkItemSlotIndex']> => {
				let index = -1;

				if (this.champion.value?.id === 'Ornn') {
					if (this.level.value >= (this as DamageSource<'Ornn'>).internalData.value._masterworkLevel) {
						index = (this as DamageSource<'Ornn'>).internalData.value.masterworkItemSlot - 1;
					}
				} else {
					const effect = this.getEffect(EffectObjectName.ornnPLivingForge);
					if (effect) {
						index = effect[0].data.value[0] - 1;
					}
				}

				return index;
			}),
			abilities: createLazyStaticRef((): UnwrapRef<IDamageSourceComputed['abilities']> => {
				const abilitiesObj = {} as UnwrapRef<IDamageSourceComputed['abilities']>;
				for (const abilityKey of ALL_CHAMPION_ABILITY_KEYS) {
					Object.defineProperty(abilitiesObj, abilityKey, {
						enumerable: true,
						configurable: true,
						get: () => this.#getAbilityKeyDescriptionsComputed(abilityKey).value,
					});
				}
				return abilitiesObj;
			}),
			dragonSoulAbility: this._createComputed(() => this.dragonSoul.value && computeDragonAbilityDescription(this.dragonSoul.value, 'soul', this, true)),
			effects: this._createShallowRef<IComputedAppliedEffect[]>([]),
			variables: createLazyStaticRef((): UnwrapRef<IDamageSourceComputed['variables']> => {
				const findItemSlotIndex = (prop: string | symbol): number => {
					if (typeof prop !== 'string') {
						return -1;
					}
					const items = this.items.value;
					for (let i = items.length - 1; i >= 0; i--) {
						if (items[i]?.id === prop) {
							return i;
						}
					}
					return -1;
				};

				const itemsProxy = new Proxy({} as Record<string, IDynamicVariables | undefined>, {
					get: (_, prop) => {
						const index = findItemSlotIndex(prop);
						return index >= 0 ? this.#getItemSlotVariablesComputed(index).value : undefined;
					},
					has: (_, prop) => findItemSlotIndex(prop) >= 0,
					ownKeys: () => {
						const keys: string[] = [];
						for (const item of this.items.value) {
							if (item && !keys.includes(item.id)) {
								keys.push(item.id);
							}
						}
						return keys;
					},
					getOwnPropertyDescriptor: (_, prop) => {
						const index = findItemSlotIndex(prop);
						if (index < 0) {
							return undefined;
						}
						return {
							enumerable: true,
							configurable: true,
							value: this.#getItemSlotVariablesComputed(index).value,
						};
					},
				});

				const shardsObj = {} as UnwrapRef<IDamageSourceComputed['variables']>['runes']['shards'];
				for (const shardSlot of ALL_RUNE_SHARD_SLOTS) {
					Object.defineProperty(shardsObj, shardSlot, {
						enumerable: true,
						configurable: true,
						get: () => this.#getRuneShardDynamicVariablesComputed(shardSlot).value,
					});
				}

				const variableAbilitiesObj = {} as UnwrapRef<IDamageSourceComputed['variables']>['abilities'];
				for (const abilityKey of ALL_CHAMPION_ABILITY_KEYS) {
					Object.defineProperty(variableAbilitiesObj, abilityKey, {
						enumerable: true,
						configurable: true,
						get: () => this.#getAbilityKeyDynamicVariablesComputed(abilityKey).value,
					});
				}

				const variablesObj = {
					items: itemsProxy,
					runes: {
						shards: shardsObj,
					},
					abilities: variableAbilitiesObj,
				} as UnwrapRef<IDamageSourceComputed['variables']>;
				Object.defineProperty(variablesObj, 'dragonSoulAbility', {
					enumerable: true,
					configurable: true,
					get: () => this.#getDragonSoulDynamicVariablesComputed().value,
				});
				return variablesObj;
			}),
		};

		this.effectsAppliedToTarget = this._createComputed(() => effectsAppliedBy(this));
		this.effectsApplicableToSelf = this._createComputed(() => effectsApplicableToSelf(this));

		this.calculateStatsHooks = this._createComputed(
			(): {
				[K in keyof ICalculateChampionStatsHookSource]?: NonNullable<ICalculateChampionStatsHookSource[K]>['handler'][];
			} => {
				const rv: ICalculateStatsGroupedHooks = {};
				for (const shard of Object.values(this.runes.value.shards)) {
					shard && groupCalculateStatsHooks(rv, (RUNE_SPECIFICS as IHypotheticalRuneSpecifics).shards[shard]);
				}
				for (const rune of this.runes.value.paths.primarySlots) {
					rune && groupCalculateStatsHooks(rv, (RUNE_SPECIFICS as IHypotheticalRuneSpecifics).slots[rune]);
				}
				for (const rune of this.runes.value.paths.secondarySlots) {
					rune && groupCalculateStatsHooks(rv, (RUNE_SPECIFICS as IHypotheticalRuneSpecifics).slots[rune]);
				}
				for (const stack of this.dragonStacks.value) {
					stack && groupCalculateStatsHooks(rv, getDragonSpecific(stack)?.stack);
				}
				this.dragonSoul.value && groupCalculateStatsHooks(rv, getDragonSpecific(this.dragonSoul.value)?.soul);
				for (const item of this.items.value) {
					item && groupCalculateStatsHooks(rv, getItemSpecific(item.id));
				}
				for (const effect of this.appliedEffects.value) {
					const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effect.abilityId.id];
					/* deliberately not using the `computed.effects` because `modifyVariableFunctions` is used in game descriptions so I didn't want it to depend on that */
					effect.data.value[0] && groupCalculateStatsHooks(rv, specific);
				}
				if (this.champion.value?.id) {
					groupCalculateStatsHooks(rv, getLoadedChampionSpecific(this.champion.value.id));
				}

				return Object.fromEntries(Object.entries(rv).map(([key, value]) => [key, value.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)).map((entry) => entry.handler)]));
			},
		);

		this.effectOntoTargetVarsHooks = this._createComputed((): IEffectOntoTargetVarsHook[] => {
			const rv: IEffectOntoTargetVarsHook[] = [];
			const championHook = this.championSpecific.value?.effectOntoTargetVars;
			championHook && rv.push(championHook);
			const dragonHook = this.dragonSoul.value && getDragonSpecific(this.dragonSoul.value)?.soul?.effectOntoTargetVars;
			dragonHook && rv.push(dragonHook);
			for (const item of this.items.value) {
				const hook = item && getItemSpecific(item.id)?.effectOntoTargetVars;
				hook && rv.push(hook);
			}
			return rv;
		});

		this.damageIOVarsHooks = this._createComputed((): IDamageIOVarsHook[] => {
			const rv: IDamageIOVarsHook[] = [];
			for (const item of this.items.value) {
				const hook = item && getItemSpecific(item.id)?.damageIOVars;
				hook && rv.push(hook);
			}
			for (const stack of this.dragonStacks.value) {
				const hook = stack && getDragonSpecific(stack)?.stack?.damageIOVars;
				hook && rv.push(hook);
			}
			const soulHook = this.dragonSoul.value && getDragonSpecific(this.dragonSoul.value)?.soul?.damageIOVars;
			soulHook && rv.push(soulHook);
			for (const effect of this.appliedEffects.value) {
				const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effect.abilityId.id];
				/* deliberately not using `computed.effects` because `modifyVariableFunctions` is used in game descriptions so we don't want `damageIOVars` to depend on it */
				if (specific?.damageIOVars && effect.data.value[0]) {
					rv.push((self, vars) => specific.damageIOVars!(self, vars, effect.data.value, effect));
				}
			}
			const championHook = this.championSpecific.value?.damageIOVars;
			championHook && rv.push(championHook);
			return rv;
		});

		this.basicAttackHooks = this._createComputed((): IBasicAttackVarsHook[] => {
			const rv: IBasicAttackVarsHook[] = [];
			for (const item of this.items.value) {
				const hook = item && getItemSpecific(item.id)?.basicAttackVars;
				hook && rv.push(hook);
			}
			for (const effect of this.appliedEffects.value) {
				const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effect.abilityId.id];
				if (specific?.basicAttackVars && effect.data.value[0]) {
					rv.push((self, vars, damageTarget) => specific.basicAttackVars!(self, vars, effect.data.value, effect, damageTarget));
				}
			}
			const championHook = this.championSpecific.value?.basicAttackVars;
			championHook && rv.push(championHook);
			return rv;
		});

		this.modifyVariableFunctions = this._createComputed((): IDamageSourceModifyVariableFunctions => this.#buildModifyVariableFunctions(false));
		this.effectVariablesModifyFunctions = this._createComputed((): IDamageSourceModifyVariableFunctions => this.#buildModifyVariableFunctions(true));

		for (let i = 0; i < (overrides.appliedEffects?.length ?? 0); i++) {
			const effect = overrides.appliedEffects![i]!;
			this.addEffect(effect.abilityId, effect.data.value, isResultsCopy, effect.source.value, effect.champion.value);
		}

		/** used in maxHealth/abilityResource watcher to ensure overrides are used only once */
		let hpAbilityResourceWatchUsedOverrides = false;
		let usedOverrideChampionOverrides = !overrides.champion?.id;

		this.watchHandles = isResultsCopy
			? []
			: [
					watch(
						this.champion,
						(c) => {
							const unwatchInternalData = () => {
								for (const unwatch of this.internalData.value?._watchHandles ?? []) {
									unwatch();
								}
							};
							const runSetupData = (champion: IChampion | undefined) => {
								this.internalData.value = (champion?.id && (getLoadedChampionSpecific(champion.id)?.setupData?.(this as any) as any)) || {};
							};
							const clampAbilityIndexes = (levelsSource: Partial<Record<INonPassiveAbilityKey, number>> | undefined, variantsSource: Partial<Record<IChampionAbilityKey, number>> | undefined) => {
								for (const abilityKey of NON_PASSIVE_ABILITY_KEYS) {
									this.abilityLevels.value[abilityKey] = Math.max(0, Math.min(levelsSource?.[abilityKey] ?? 0, this.maxAbilityLevels.value[abilityKey]));
								}
								for (const abilityKey of ALL_CHAMPION_ABILITY_KEYS) {
									this.abilityVariantsIndexes.value[abilityKey] = Math.max(0, Math.min(variantsSource?.[abilityKey] ?? 0, maxAbilityVariantIndex(this.champion.value, abilityKey)));
								}
							};

							unwatchInternalData();

							/* for test fixtures, assign the fixtured properties (keeping the current ones, assuming they are unnecessary for the test) */
							if (c && overrides._testChampion) {
								for (const property in overrides._testChampion) {
									if (property === 'abilities') {
										for (const abilityKey in overrides._testChampion.abilities!) {
											c.abilities[abilityKey as IChampionAbilityKey] = overrides._testChampion.abilities[abilityKey as IChampionAbilityKey]! as IChampionAbility;
										}
										allChampionAbilitiesVariantsCache.delete(c);
									} else {
										c[property as keyof IChampion] = overrides._testChampion[property as keyof IChampion] as any;
									}
								}
							}

							if (this.fromStringifiedInternalData) {
								clampAbilityIndexes(this.abilityLevels.value, this.abilityVariantsIndexes.value);
								runSetupData(c);

								/* if there's any stringified internal data, go through the keys of normally created internalData above, and for each stringified value, assign it to the key with corresponding index. Then unwatch the watchHandles potentially created above and run `setupData` again, this time with stringified data set. All of that is necessary because only stringified data's values are stored, so need to do a dry run to know which value is for which key */
								const internalDataKeys = Object.keys(this.internalData.value).filter((key) => !key.startsWith('_'));
								if (internalDataKeys.length && this.fromStringifiedInternalData.length) {
									for (let i = 0; i < internalDataKeys.length; i++) {
										const key = internalDataKeys[i]!;
										if (this.fromStringifiedInternalData[i] !== undefined) {
											this.internalData.value[key as keyof (typeof this.internalData)['value']] = this.fromStringifiedInternalData[i];
										}
									}
									unwatchInternalData();
									runSetupData(c);
								}
								this.internalData.value._watchHandles && markRaw(this.internalData.value._watchHandles);

								this.fromStringifiedInternalData = undefined;
								return;
							}

							if (cloned) {
								cloned = false;
							} else if (overrides.champion?.id && !usedOverrideChampionOverrides) {
								clampAbilityIndexes(overrides.abilityLevels, overrides.abilityVariants);
								usedOverrideChampionOverrides = true;
							} else {
								const level = c?.id === 'TargetDummy' ? 1 : 0;
								this.abilityLevels.value = { q: level, w: level, e: level, r: level };
								this.abilityVariantsIndexes.value = { passive: 0, q: 0, w: 0, e: 0, r: 0 };
								this.internalData.value = {} as any;
							}

							runSetupData(this.champion.value);
							this.internalData.value._watchHandles && markRaw(this.internalData.value._watchHandles);
						},
						{ flush: 'sync' },
					),

					watch(
						() => [this.maxHealth.value, this.maxAbilityResource.value, this.champion.value?.id] as [number, number, string | undefined],
						([currentMaxHp, currentMaxAbilityResource, championId], previousValues) => {
							let markOverridesUsed = false;
							let useFirstChampionLoadOverride = false;

							if (championId !== previousValues?.[2]) {
								this.currentHealth.value = this.hpAbilityResourceOverridesOnFirstChampLoad?.hp ?? this.stats.value?.total.hp ?? 0;
								this.currentAbilityResource.value = this.hpAbilityResourceOverridesOnFirstChampLoad?.abilityResource ?? this.stats.value?.total.mana ?? 0;
								useFirstChampionLoadOverride = true;
							}

							if (this.listedChampion.value?.id === this.champion.value?.id) {
								if (!hpAbilityResourceWatchUsedOverrides && overrides.currentHealth !== undefined) {
									this.currentHealth.value = Math.max(0, Math.min(overrides.currentHealth, currentMaxHp ?? 0));
									markOverridesUsed = true;
								} else if (this.currentHealth.value === previousValues?.[0] && !useFirstChampionLoadOverride) {
									this.currentHealth.value = currentMaxHp ?? 0;
								} else {
									this.currentHealth.value = previousValues?.[0] === undefined ? (currentMaxHp ?? 0) : Math.min(this.currentHealth.value, currentMaxHp ?? 0);
								}

								if (!hpAbilityResourceWatchUsedOverrides && overrides.currentAbilityResource !== undefined) {
									this.currentAbilityResource.value = Math.max(0, Math.min(overrides.currentAbilityResource, currentMaxAbilityResource ?? 0));
									markOverridesUsed = true;
								} else if (this.currentAbilityResource.value === previousValues?.[1] && !useFirstChampionLoadOverride) {
									this.currentAbilityResource.value = currentMaxAbilityResource ?? 0;
								} else {
									const abilityResourceStartAt = this.champion.value ? getLoadedChampionSpecific(this.champion.value.id)?.abilityResourceStartAt : undefined;
									if (abilityResourceStartAt !== undefined && !this.hpAbilityResourceOverridesOnFirstChampLoad && useFirstChampionLoadOverride) {
										this.currentAbilityResource.value = Math.max(0, Math.min(abilityResourceStartAt, currentMaxAbilityResource ?? 0));
									} else {
										this.currentAbilityResource.value = previousValues?.[1] === undefined ? (currentMaxAbilityResource ?? 0) : Math.min(this.currentAbilityResource.value, currentMaxAbilityResource ?? 0);
									}
								}
							}

							hpAbilityResourceWatchUsedOverrides ||= markOverridesUsed;
							if (useFirstChampionLoadOverride) {
								this.hpAbilityResourceOverridesOnFirstChampLoad = undefined;
								hpAbilityResourceWatchUsedOverrides = true;
							}
						},
						{ immediate: true },
					),

					watch(
						this.roleQuest,
						(value) => {
							if (value !== 'top' && this.level.value > 18) {
								this.level.value = 18;
							}

							if (value === 'bot') {
								const bootsIndex = this.items.value.findIndex((item) => item?.isBoots);
								const boots = this.items.value[bootsIndex];
								if (~bootsIndex) {
									this.items.value[bootsIndex] = undefined;
									this.items.value[6] = boots;
								}
							} else if (this.items.value[6]?.isBoots) {
								const firstEmptyIndex = this.items.value.indexOf(undefined);
								if (~firstEmptyIndex) {
									this.items.value[firstEmptyIndex] = this.items.value[6];
									this.items.value[6] = undefined;
								}
							}

							handleRoleQuestItems(this.items.value, this.roleQuest.value);
						},
						{ immediate: true },
					),

					watch(this.isRanged, (value) => {
						if (!value && this.champion.value?.id !== 'Jayce') {
							for (let i = 0; i < this.items.value.length; i++) {
								const item = this.items.value[i];
								if (item && (RANGED_ONLY_ITEMS as string[]).includes(item.id)) {
									this.items.value[i] = undefined;
								}
							}
						}
					}),

					watch(
						() => this.items.value.map((i) => i?.id),
						(newIds, oldIds) => {
							const removedItems = oldIds?.filter((id) => !newIds.includes(id)) ?? [];
							const addedItems = newIds.filter((id) => !oldIds?.includes(id));
							for (const addedId of addedItems) {
								addedId && getItemSpecific(addedId)?.setupData?.(this);
							}

							const usedProperties = newIds.flatMap((id) => (id ? (getItemSpecific(id)?.internalDataProperties ?? []) : []));
							for (const removedId of removedItems) {
								cleanupUnusedInternalProperties(this.internalItemData.value, removedId ? getItemSpecific(removedId)?.internalDataProperties : undefined, usedProperties);
							}
						},
						{ immediate: true, deep: true },
					),

					/* watcher for internalDragonData management */
					watch(
						() => [this.dragonSoul.value, this.dragonStacks.value.map((stack) => stack)] as [IDragonName | undefined, (IDragonName | undefined)[]],
						([newSoul, newStacks], oldValue) => {
							const oldSoul = oldValue?.[0];
							const oldStacks = oldValue?.[1];
							const newSoulSpecific = newSoul ? getDragonSpecific(newSoul)?.soul : undefined;
							newSoulSpecific?.setupData?.(this);

							const removedStacks: IDragonName[] = [];
							for (const newStack of newStacks) {
								if (newStack && !oldStacks?.includes(newStack)) {
									getDragonSpecific(newStack)?.stack?.setupData?.(this);
								}
							}
							if (oldStacks) {
								for (const oldStack of oldStacks) {
									if (oldStack && !newStacks.includes(oldStack) && !removedStacks.includes(oldStack)) {
										removedStacks.push(oldStack);
									}
								}
							}

							const usedProperties: string[] = [];
							if (newSoulSpecific?.internalDataProperties) {
								usedProperties.push(...newSoulSpecific.internalDataProperties);
							}
							for (const stack of newStacks) {
								const properties = stack ? getDragonSpecific(stack)?.stack?.internalDataProperties : undefined;
								if (properties) {
									usedProperties.push(...properties);
								}
							}

							if (oldSoul && oldSoul !== newSoul) {
								cleanupUnusedInternalProperties(this.internalDragonData.value, getDragonSpecific(oldSoul)?.soul?.internalDataProperties, usedProperties);
							}
							for (const dragon of removedStacks) {
								cleanupUnusedInternalProperties(this.internalDragonData.value, getDragonSpecific(dragon)?.stack?.internalDataProperties, usedProperties);
							}
						},
						{ immediate: true, deep: true },
					),

					/* registered last so that synchronous cache hits trigger all other watchers (e.g. `this.champion` and `maxHealth`) cleanly */
					watch(
						this.listedChampion,
						async (c) => {
							if (!c) {
								this.champion.value = undefined;
								return;
							}

							const loadedChampion = getLoadedChampion(c.id);
							if (loadedChampion && hasLoadedChampionSpecific(c.id)) {
								this.champion.value = loadedChampion;
								return;
							}

							this.champion.value = undefined;

							const [champion] = await Promise.all([loadedChampion ?? useChampion(c.id), hasLoadedChampionSpecific(c.id) ? getLoadedChampionSpecific(c.id) : useChampionSpecific(c.id)]);
							if (this.listedChampion.value?.id === champion?.id) {
								this.champion.value = champion;
							}
						},
						{ immediate: true, flush: 'sync' },
					),
				];

		markRaw(this);
	}

	/** reuses scoreboard `stats` and `formattedStatTotals` on an unmodified `isResultsCopy` when the champion's stats do not depend on the target */
	_seedComputedStatsFrom(base: DamageSource): void {
		if (!this.isResultsCopy || base.isLoading.value || this.champion.value !== base.champion.value || this.championSpecific.value?.statsDependOnTarget) {
			return;
		}
		this._seededStats = base.stats.value;
		this._seededFormattedStatTotals = base.computed.formattedStatTotals.value;
		this._seededStatsRev = this._rev;
	}

	clone(overrides: IOverrides = {}, noWatch?: boolean): DamageSource<Id> {
		const rawRunes = toRaw(this.runes.value);
		return new DamageSource<Id>(
			{
				champion: this.listedChampion.value,
				level: this.level.value,
				items: [...toRaw(this.items.value)],
				runes: {
					paths: {
						...rawRunes.paths,
						primarySlots: [...rawRunes.paths.primarySlots],
						secondarySlots: [...rawRunes.paths.secondarySlots],
					},
					shards: { ...rawRunes.shards },
				},
				currentHealth: this.currentHealth.value,
				currentAbilityResource: this.currentAbilityResource.value,
				abilityLevels: { ...toRaw(this.abilityLevels.value) },
				abilityVariants: { ...toRaw(this.abilityVariantsIndexes.value) },
				dragonStacks: [...toRaw(this.dragonStacks.value)],
				dragonSoul: this.dragonSoul.value,
				roleQuest: this.roleQuest.value,
				/* not cloned because the `IChampionSpecific.setupData` should handle safely using previous values to create new ones */
				internalData: this.internalData.value as any,
				/* has to be cloned because multiple items use the same object and only set its properties */
				internalItemData: { ...toRaw(this.internalItemData.value) },
				/* same as `internalItemData` */
				internalDragonData: { ...toRaw(this.internalDragonData.value) },
				/* not cloned, same as `internalData` */
				appliedEffects: this.appliedEffects.value,
				...overrides,
			},
			true,
			noWatch,
			this.sourcesTargetsRef,
		);
	}

	clear(): void {
		this.listedChampion.value = undefined;
		this.champion.value = undefined;
		this.level.value = 1;
		this.items.value.fill(undefined);
		this.itemsUndoSnapshots.value.length = 0;
		this.runes.value.paths.primary = 'Precision';
		this.runes.value.paths.primarySlots.length = 0;
		this.runes.value.paths.secondary = undefined;
		this.runes.value.paths.secondarySlots.length = 0;
		for (const shardSlot of ALL_RUNE_SHARD_SLOTS) {
			this.runes.value.shards[shardSlot] = undefined;
		}
		this.currentHealth.value = this.stats.value?.total.hp ?? 0;
		this.currentAbilityResource.value = this.stats.value?.total.mana ?? 0;
		for (const abilityKey of NON_PASSIVE_ABILITY_KEYS) {
			this.abilityLevels.value[abilityKey] = 0;
		}
		for (const abilityKey of ALL_CHAMPION_ABILITY_KEYS) {
			this.abilityVariantsIndexes.value[abilityKey] = 0;
		}
		this.dragonStacks.value.fill(undefined);
		this.dragonSoul.value = undefined;
		this.roleQuest.value = undefined;
		this.appliedEffects.value.length = 0;
		this.computed.effects.value.length = 0;
		if (!this._nonReactive) {
			triggerRef(this.computed.effects);
		}
		this._rev++;
	}

	getWatchable(): MaybeRefOrGetter[] {
		return [
			this.champion,
			this.isLoading,
			this.level,
			() => this.items.value.map((item) => item?.id).join('-'),
			() => this.runes.value.paths.primary,
			() => this.runes.value.paths.secondary,
			() => this.runes.value.paths.primarySlots.join('-').concat(this.runes.value.paths.secondarySlots.join('-')),
			() => Object.values(this.runes.value.shards).join('-'),
			this.currentHealth,
			this.currentAbilityResource,
			() => Object.values(this.abilityLevels.value).join('-'),
			() => Object.values(this.abilityVariantsIndexes.value).join('-'),
			this.roleQuest,
			() => this.dragonStacks.value.join('-'),
			this.dragonSoul,
			() => Object.values(this.internalData.value || {}).join('-'),
			() => Object.values(this.internalItemData.value || {}).join('-'),
			() => Object.values(this.internalDragonData.value || {}).join('-'),
			() => this.appliedEffects.value.map((effect) => `${effect.abilityId.id}'${effect.data.value.join('*')}'${effect.source.value?.id ?? ''}'${effect.champion.value?.id ?? ''}'${effect.watch?.(effect) ?? ''}`).join('l'),
		];
	}

	/** @internal for skipping unnecessary ref creation in result copy damage sources */
	_createRef<T>(value: T): Ref<T> {
		return (this._nonReactive ? new NonReactiveRef(this, value) : ref(value)) as Ref<T>;
	}

	/** @internal for skipping unnecessary ref creation in result copy damage sources */
	_createShallowRef<T>(value?: T): ShallowRef<T> {
		return (this._nonReactive ? new NonReactiveRef(this, value as T) : shallowRef(value as T)) as ShallowRef<T>;
	}

	/** @internal for skipping unnecessary ref creation in result copy damage sources */
	_createComputed<T>(getter: () => T): ComputedRef<T> {
		return (this._nonReactive ? new NonReactiveComputed(this, getter) : computed(getter)) as ComputedRef<T>;
	}

	static fromStringifiedData(data: string, sourcesTargetsRef?: InstanceType<typeof DamageSource>['sourcesTargetsRef']): DamageSource {
		const rv = new DamageSource(undefined, undefined, undefined, sourcesTargetsRef);

		const [
			championKey,
			rawLevel,
			rawItemIds,
			rawPrimaryRunes,
			rawSecondaryRunes,
			rawShards,
			rawCurrentHealth,
			rawCurrentAbilityResource,
			rawAbilityLevels,
			rawAbilityVariants,
			rawDragonStacks,
			rawDragonSoulIndex,
			rawInternalData,
			rawInternalItemData,
			rawInternalDragonData,
			rawEffectsData,
			rawRoleQuestIndex,
		] = data.split('_');

		if (rawRoleQuestIndex?.length) {
			const parsedIndex = Number.parseInt(rawRoleQuestIndex);

			if (!Number.isNaN(parsedIndex)) {
				rv.roleQuest.value = ROLE_QUEST_KEYS[parsedIndex];
			}
		}

		if (rawLevel) {
			const level = Number.parseInt(rawLevel);
			if (!Number.isNaN(level)) {
				rv.level.value = Math.max(1, Math.min(rv.maxLevel.value, level));
			}
		}

		parseKeyValueData(rawInternalItemData, rv.internalItemData.value);
		parseKeyValueData(rawInternalDragonData, rv.internalDragonData.value);

		if (rawItemIds?.length) {
			const itemIds = rawItemIds.split('-').filter(Boolean);
			if (itemIds.length) {
				for (let i = 0; i < Math.min(itemIds.length, rv.items.value.length); i++) {
					const item = ITEMS[itemIds[i]!];
					if (item && itemBuyability(item, rv, false) === 1) {
						rv.items.value[i] = item;
					}
				}
				handleRoleQuestItems(rv.items.value, rv.roleQuest.value);
			}
		}

		if (rawPrimaryRunes?.length) {
			const primaryRunePathIndex = rawPrimaryRunes[0]!;
			const parsedIndex = Number.parseInt(primaryRunePathIndex);
			const primaryPath = RUNE_PATH_KEYS[parsedIndex];
			if (primaryPath) {
				rv.runes.value.paths.primary = primaryPath;
				const primarySlotKeys = RUNE_PATH_SLOT_OPTION_KEYS[primaryPath];

				for (const slot of parseStringifiedRunePathSlots(rawPrimaryRunes.slice(1))) {
					if (slot) {
						const [slotIndex, optionIndex] = slot;
						if (slotIndex >= 0 && slotIndex <= 3) {
							rv.runes.value.paths.primarySlots[slotIndex] = primarySlotKeys[slotIndex]![optionIndex];
						}
					}
				}
			}
		}

		if (rawSecondaryRunes?.length) {
			const rawSecondaryRunePathIndex = rawSecondaryRunes[0]!;
			const parsedIndex = Number.parseInt(rawSecondaryRunePathIndex);
			const secondaryPath = RUNE_PATH_KEYS[parsedIndex];
			if (secondaryPath) {
				rv.runes.value.paths.secondary = secondaryPath;
				const secondarySlotKeys = RUNE_PATH_SLOT_OPTION_KEYS[secondaryPath];

				const slots = parseStringifiedRunePathSlots(rawSecondaryRunes.slice(1));
				for (let i = 0; i < 2; i++) {
					if (slots[i]) {
						const [slotIndex, optionIndex] = slots[i]!;
						const slotOptionKeys = secondarySlotKeys[slotIndex];
						if (slotOptionKeys) {
							rv.runes.value.paths.secondarySlots[i] = slotOptionKeys[optionIndex];
						}
					}
				}
			}
		}

		if (rawShards?.length) {
			for (let i = 0; i < RUNE_SHARD_SLOTS.length; i++) {
				const shardOptionIndex = rawShards[i];
				if (shardOptionIndex !== undefined) {
					const parsedIndex = Number.parseInt(shardOptionIndex);
					if (!Number.isNaN(parsedIndex)) {
						const [shardSlotKey, shardSlotOptionKeys] = RUNE_SHARD_SLOTS[i]!;
						if (shardSlotOptionKeys[parsedIndex]) {
							rv.runes.value.shards[shardSlotKey] = shardSlotOptionKeys[parsedIndex] as any;
						}
					}
				}
			}
		}

		const restoredHp = parseNonNegativeFloat(rawCurrentHealth);
		if (restoredHp !== undefined) {
			rv.currentHealth.value = restoredHp;
		}
		const restoredAbilityResource = parseNonNegativeFloat(rawCurrentAbilityResource);
		if (restoredAbilityResource !== undefined) {
			rv.currentAbilityResource.value = restoredAbilityResource;
		}

		parseAbilityIndices(rawAbilityLevels, NON_PASSIVE_ABILITY_KEYS, rv.abilityLevels.value);
		parseAbilityIndices(rawAbilityVariants, ALL_CHAMPION_ABILITY_KEYS, rv.abilityVariantsIndexes.value);

		if (rawDragonStacks?.length) {
			for (let i = 0; i < rv.dragonStacks.value.length; i++) {
				const parsedIndex = rawDragonStacks[i] ? Number.parseInt(rawDragonStacks[i]!) : undefined;
				if (parsedIndex !== undefined && !Number.isNaN(parsedIndex) && ~parsedIndex) {
					rv.dragonStacks.value[i] = DRAGON_KEYS[parsedIndex];
				}
			}
		}

		if (rawDragonSoulIndex?.length) {
			const parsedIndex = Number.parseInt(rawDragonSoulIndex);

			if (!Number.isNaN(parsedIndex)) {
				rv.dragonSoul.value = DRAGON_KEYS[parsedIndex];
			}
		}

		if (rawEffectsData?.length) {
			rv.fromStringifiedEffectSources = [];
			for (const rawEffect of rawEffectsData.split('l')) {
				const [effectStringifyId, ...rawData] = rawEffect.split('*');
				const effectObjectName = effectStringifyId ? EFFECT_STRINGIFY_ID_TO_OBJECT_NAME[effectStringifyId] : undefined;
				if (effectObjectName) {
					const data = rawData
						.map((rawValue, index) => {
							if (index === rawData.length - 1) {
								const [actualRawValue, maybeEffectSource] = rawValue.split('o');
								rawValue = actualRawValue!;
								rv.fromStringifiedEffectSources!.push(maybeEffectSource);
							}
							const value = rawValue ? Number.parseFloat(rawValue) : undefined;
							if (!Number.isNaN(value)) {
								return value;
							}
							return undefined;
						})
						.filter((v) => v !== undefined) as number[];
					rv.addEffect(GameAbilityId.build(AbilityType.effect, effectObjectName), data as any);
				}
			}
		}

		if (championKey && CHAMPION_KEY_TO_ID[championKey]) {
			const fromStringifiedInternalData: (number | undefined)[] = [];
			if (rawInternalData?.length) {
				for (const rawValue of rawInternalData.split('*')) {
					const value = Number.parseFloat(rawValue);
					fromStringifiedInternalData.push(Number.isNaN(value) ? undefined : value);
				}
			}
			rv.fromStringifiedInternalData = fromStringifiedInternalData;
			rv.hpAbilityResourceOverridesOnFirstChampLoad = {
				hp: restoredHp,
				abilityResource: restoredAbilityResource,
			};
			rv.listedChampion.value = CHAMPIONS[CHAMPION_KEY_TO_ID[championKey]];
		}

		return rv;
	}

	/**
	 * supposed to be used when `new DamageSource({ champion: CHAMPIONS.TargetDummy })` is expected to have `this.champion.value` resolved to the one passed in the constructor
	 * @example
	 * ```ts
	 * const source1 = new DamageSource({ champion: CHAMPIONS.XinZhao });
	 * const source2 = await new DamageSource({ champion: CHAMPIONS.Zaahen }).await();
	 * console.log(source1.champion.value?.name, source2.champion.value?.name); // undefined, Zaahen
	 * ```
	 */
	async await<T extends IChampionId | undefined = Id>(championId: T = this.listedChampion.value?.id): Promise<DamageSource<T>> {
		const isChampionReady = () => this.champion.value?.id === championId && (!championId || hasLoadedChampionSpecific(championId));
		const areEffectChampionsReady = () => !this.appliedEffects.value.some((effect) => effect.champion.value instanceof Promise);

		if (!isChampionReady() || !areEffectChampionsReady()) {
			await new Promise<void>((resolve) => {
				const unwatch = watch(
					() => [this.champion.value, this.listedChampion.value, championId ? hasLoadedChampionSpecific(championId) : true, this.appliedEffects.value.map((effect) => effect.champion.value)] as const,
					([champion, listedChampion]) => {
						if (isChampionReady() && areEffectChampionsReady()) {
							unwatch();
							resolve();
						} else if (listedChampion?.id !== championId && (!listedChampion || champion?.id === listedChampion.id) && areEffectChampionsReady()) {
							unwatch();
							console.warn('[damageSource] different champion than awaited arrived', {
								expected: championId,
								actual: champion?.id,
							});
							resolve();
						}
					},
				);
			});
		}

		await nextTick();
		return this as unknown as DamageSource<T>;
	}

	addItem(item: IItem, consumeComponents = true, slotIndex?: number): undefined {
		this.itemsUndoSnapshots.value.push([...this.items.value]);
		if (consumeComponents) {
			const consumedInventoryIndexes = consumeItemComponents(item.id, this.items.value);
			for (const index of consumedInventoryIndexes) {
				this.items.value[index] = undefined;
			}
		}

		const placeInFirstEmptySlot = (itemToPlace: IItem) => {
			for (let i = 0; i < 6; i++) {
				if (!this.items.value[i]) {
					this.items.value[i] = itemToPlace;
					break;
				}
			}
		};

		if (this.roleQuest.value === 'bot' && item.isBoots) {
			this.items.value[6] = item;
		} else if (slotIndex !== undefined) {
			const itemAtSlot = this.items.value[slotIndex];
			this.items.value[slotIndex] = item;
			if (itemAtSlot) {
				placeInFirstEmptySlot(itemAtSlot);
			}
		} else {
			placeInFirstEmptySlot(item);
		}

		handleRoleQuestItems(this.items.value, this.roleQuest.value);
		this._rev++;
	}

	removeItem(index: number): IItem | undefined {
		const item = this.items.value[index];
		if (item) {
			this.itemsUndoSnapshots.value.push([...this.items.value]);
			this.items.value[index] = undefined;
			this._rev++;
			return item;
		}
	}

	moveItem(item: IItem, targetSlotIndex: number, source: DamageSource, fromSlotIndex: number): void {
		let itemAtSlot = this.items.value[targetSlotIndex];
		const isBotQuest = this.roleQuest.value === 'bot';

		if (isBotQuest && item.isBoots) {
			itemAtSlot = this.items.value[6];
			targetSlotIndex = 6;
			this.items.value[6] = item;
		} else if (isBotQuest && targetSlotIndex === 6) {
			this.addItem(item, false);
			return;
		} else {
			this.items.value[targetSlotIndex] = item;
		}

		if (item.isBoots) {
			const otherBootsIndex = this.items.value.findIndex((item, index) => item?.isBoots && index !== targetSlotIndex);
			if (~otherBootsIndex) {
				itemAtSlot = this.removeItem(otherBootsIndex)!;
			}
		}

		itemAtSlot && source.addItem(itemAtSlot, false, !itemAtSlot.isBoots && fromSlotIndex === 6 ? undefined : fromSlotIndex);
		handleRoleQuestItems(this.items.value, this.roleQuest.value);
		this._rev++;
	}

	getEffect<T extends EffectObjectName>(effectObjectName: T): [IDamageSourceEffect<IEffectAbilityId<T>>, index: number] | undefined {
		const index = this.appliedEffects.value.findIndex((effect) => effect.abilityId.id === effectObjectName);

		return ~index ? [this.appliedEffects.value[index]! as unknown as IDamageSourceEffect<IEffectAbilityId<T>>, index] : undefined;
	}

	addEffect<T extends IEffectAbilityId>(
		abilityId: T,
		data?: UnwrapRef<IDamageSourceEffect<T>['data']>,
		/** when data is already expected to be "safe", not in need of `setupData`, like from `EFFECT_SPECIFICS.itemAppliedOnTargetEffectData` */
		trustData = false,
		source?: UnwrapRef<IDamageSourceEffect<T>['source']>,
		champion?: UnwrapRef<IDamageSourceEffect<T>['champion']>,
		/** when an effect is to be intentionally replaced by the same one from another source. For example, when a champion has a shortcut for applying that same effect (`applyEffectsFromTo`) it overrides (when its value is non-0) the same, externally set, one */
		intendedOverride = false,
	): IDamageSourceEffect<T> {
		const specific: IEffectSpecific<any> = EFFECT_SPECIFICS[abilityId.id];
		const existingEffectIndex = this.appliedEffects.value.findIndex((effect) => GameAbilityId.isSame(effect.abilityId, abilityId));

		if (~existingEffectIndex) {
			!intendedOverride && console.warn('[DamageSource addEffect] adding existing effect', abilityId);

			if (data && trustData) {
				this.appliedEffects.value[existingEffectIndex]!.data.value = this._nonReactive ? toRaw(data) : data;
			} else {
				this.appliedEffects.value[existingEffectIndex]!.data.value = specific.setupData(data as any, this);
			}

			const existingEffect = this.appliedEffects.value[existingEffectIndex]!;
			existingEffect.source.value = source;
			if (champion !== undefined) {
				assignEffectChampion(existingEffect, specific, this.isResultsCopy, champion);
			}

			return existingEffect as unknown as IDamageSourceEffect<T>;
		} else {
			const rv: IDamageSourceEffect<any> = {
				abilityId,
				data: this._createRef([]),
				source: this._createShallowRef(source),
				champion: this._createShallowRef(champion),
				watch: specific.watch,
			};
			if (!this._nonReactive) {
				markRaw(rv);
			}

			if (data && trustData) {
				rv.data.value = this._nonReactive ? toRaw(data) : data;
			} else {
				rv.data.value = specific.setupData(data as any, this);
			}

			assignEffectChampion(rv, specific, this.isResultsCopy, champion);

			this.appliedEffects.value.push(rv);
			this.computed.effects.value.push(computeAppliedEffect(this, this.appliedEffects.value.at(-1)!));
			if (!this._nonReactive) {
				triggerRef(this.computed.effects);
			}
			this._rev++;
			return rv;
		}
	}

	removeEffect(effectObjectName: EffectObjectName): void {
		const index = this.appliedEffects.value.findIndex((effect) => effect.abilityId.id === effectObjectName);
		if (~index) {
			this.appliedEffects.value.splice(index, 1);
			this.computed.effects.value.splice(index, 1);
			if (!this._nonReactive) {
				triggerRef(this.computed.effects);
			}
			this._rev++;
		}
	}

	shapeshift(): void {
		if (this.champion.value?.id && !SHAPESHIFTING_CHAMPION_IDS.includes(this.champion.value.id)) {
			console.warn('shapeshift called on not a shapeshifter', this.champion.value.id);
			return;
		}

		for (const abilityKey in this.abilityVariantsIndexes.value) {
			if (this.computed.abilities.value[abilityKey as IChampionAbilityKey].length > 1) {
				this.abilityVariantsIndexes.value[abilityKey as IChampionAbilityKey] ^= 1;
			}
		}
		this._rev++;
	}

	#buildModifyVariableFunctions(forEffects: boolean): IDamageSourceModifyVariableFunctions {
		/*
		 * if this is not a results copy, the variables will be used in displayed descriptions for items/abilities and they shouldn't be modified by any effects
		 * `isResultsCopy` being true means that this damage source was cloned so that the effects/calculationDamageTarget can be set on it without modifying the original one. Then the variable values are displayed in the table and should be affected by effects
		 * this might not be probably the cleanest way of doing so and ideally original damage sources could be used (no cloning) with external `calculateVariables(source, target)` stored in results but atm it's good enough
		 */
		if (!this.isResultsCopy) {
			return EMPTY_MODIFY_VARIABLE_FUNCTIONS;
		}

		const rv: IDamageSourceModifyVariableFunctions = {};
		const damageTarget = this.calculationDamageTarget.value;
		for (const [modifyVariableType, modifyVariableFn] of GLOBAL_MODIFY_VARIABLE_FNS_ENTRIES) {
			const target = forEffects && EFFECT_VARIABLE_SELF_TARGET_TYPES.has(modifyVariableType) ? this : damageTarget;
			(rv[modifyVariableType] ??= []).push((value, meta) => modifyVariableFn(value, meta, this, target));
		}
		for (const effect of this.appliedEffects.value) {
			const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effect.abilityId.id];
			/* deliberately not using the `computed.effects` because `modifyVariableFunctions` is used in game descriptions so I didn't want it to depend on that */
			if (specific?.modifyVariable && effect.data.value[0]) {
				const handler = (value: number, meta: IVariableModifyMeta) => specific.modifyVariable!.handler(value, meta, effect.data.value);
				for (const type of specific.modifyVariable.type) {
					(rv[type] ??= []).push(handler);
				}
			}
		}
		return rv;
	}

	#itemSlotVariables: ComputedRef<IDynamicVariables | undefined>[] = [];
	#getItemSlotVariablesComputed(slotIndex: number): ComputedRef<IDynamicVariables | undefined> {
		let c = this.#itemSlotVariables[slotIndex];
		if (!c) {
			c = this._createComputed((): IDynamicVariables | undefined => {
				const item = this.items.value[slotIndex];
				if (!item) {
					return undefined;
				}
				const specificVariables = getItemSpecific(item.id)?.variables;
				if (!specificVariables) {
					return EMPTY_DYNAMIC_VARIABLES;
				}
				return calculateDynamicVariables(this, this.calculationDamageTarget.value, specificVariables) ?? EMPTY_DYNAMIC_VARIABLES;
			});
			this.#itemSlotVariables[slotIndex] = c;
		}
		return c;
	}

	/** internal helper so per-slot item descriptions track only their own slot's dynamic variables */
	getItemSlotDynamicVariables(slotIndex: number): IDynamicVariables | undefined {
		return this.#getItemSlotVariablesComputed(slotIndex).value;
	}

	#itemSlotDescriptions: ComputedRef<IComputedItemDescription | undefined>[] = [];
	#getItemSlotDescriptionComputed(slotIndex: number): ComputedRef<IComputedItemDescription | undefined> {
		let c = this.#itemSlotDescriptions[slotIndex];
		if (!c) {
			c = this._createComputed((): IComputedItemDescription | undefined => {
				const item = this.items.value[slotIndex];
				return item && computeItemDescription(item, this, undefined, slotIndex);
			});
			this.#itemSlotDescriptions[slotIndex] = c;
		}
		return c;
	}

	#championDynamicVariables: ComputedRef<IDynamicVariables | undefined> | undefined;
	#getChampionDynamicVariablesComputed(): ComputedRef<IDynamicVariables | undefined> {
		return (this.#championDynamicVariables ??= this._createComputed(() => calculateDynamicVariables(this, this.calculationDamageTarget.value, this.championSpecific.value?.variables)));
	}

	#abilityKeyOwnDynamicVariables: Partial<Record<IChampionAbilityKey, ComputedRef<IDynamicVariables | undefined>>> = {};
	#getAbilityKeyOwnDynamicVariablesComputed(abilityKey: IChampionAbilityKey): ComputedRef<IDynamicVariables | undefined> {
		return (this.#abilityKeyOwnDynamicVariables[abilityKey] ??= this._createComputed(() => calculateDynamicVariables(this, this.calculationDamageTarget.value, this.championSpecific.value?.[abilityKey]?.variables)));
	}

	#abilityKeyDynamicVariables: Partial<Record<IChampionAbilityKey, ComputedRef<(IDynamicVariables | undefined)[]>>> = {};
	#getAbilityKeyDynamicVariablesComputed(abilityKey: IChampionAbilityKey): ComputedRef<(IDynamicVariables | undefined)[]> {
		return (this.#abilityKeyDynamicVariables[abilityKey] ??= this._createComputed((): (IDynamicVariables | undefined)[] => {
			/* test fixtures might not have all abilities filled so guard against it */
			const variants = this.champion.value?.abilities[abilityKey]?.variants;
			if (!variants?.length) {
				return [];
			}
			const arr: (IDynamicVariables | undefined)[] = [];
			for (let variantIndex = 0; variantIndex < variants.length; variantIndex++) {
				let variantComputed: ComputedRef<IDynamicVariables> | undefined;
				Object.defineProperty(arr, variantIndex, {
					enumerable: true,
					configurable: true,
					get: () =>
						(variantComputed ??= this._createComputed((): IDynamicVariables => {
							const championDynamicVariables = this.#getChampionDynamicVariablesComputed().value;
							const abilityDynamicVariables = this.#getAbilityKeyOwnDynamicVariablesComputed(abilityKey).value;
							const variantSpecific = this.championSpecific.value?.[abilityKey]?.[variantIndex];
							const variantDynamicVariables = variantSpecific?.variables ? calculateDynamicVariables(this, this.calculationDamageTarget.value, variantSpecific.variables) : undefined;

							return {
								values: Object.assign({ ...championDynamicVariables?.values }, abilityDynamicVariables?.values, variantDynamicVariables?.values),
								meta: Object.assign({ ...championDynamicVariables?.meta }, abilityDynamicVariables?.meta, variantDynamicVariables?.meta),
							};
						})).value,
				});
			}
			return arr;
		}));
	}

	#runeShardDynamicVariables: Partial<Record<IRuneShardSlotName, ComputedRef<IDynamicVariables | undefined>>> = {};
	#getRuneShardDynamicVariablesComputed(shardSlot: IRuneShardSlotName): ComputedRef<IDynamicVariables | undefined> {
		return (this.#runeShardDynamicVariables[shardSlot] ??= this._createComputed(() => {
			const shardValue = this.runes.value.shards[shardSlot];
			return shardValue && calculateDynamicVariables(this, this.calculationDamageTarget.value, (RUNE_SPECIFICS as IHypotheticalRuneSpecifics).shards[shardValue]?.variables);
		}));
	}

	#dragonSoulDynamicVariables: ComputedRef<IDynamicVariables | undefined> | undefined;
	#getDragonSoulDynamicVariablesComputed(): ComputedRef<IDynamicVariables | undefined> {
		return (this.#dragonSoulDynamicVariables ??= this._createComputed(() => this.dragonSoul.value && calculateDynamicVariables(this, this.calculationDamageTarget.value, getDragonSpecific(this.dragonSoul.value)?.soul?.variables)));
	}

	#abilityKeyDescriptions: Partial<Record<IChampionAbilityKey, ComputedRef<IComputedAbilityDescription[]>>> = {};
	#getAbilityKeyDescriptionsComputed(abilityKey: IChampionAbilityKey): ComputedRef<IComputedAbilityDescription[]> {
		return (this.#abilityKeyDescriptions[abilityKey] ??= this._createComputed((): IComputedAbilityDescription[] => {
			const champion = this.champion.value;
			const variants = champion?.abilities[abilityKey]?.variants;
			if (!variants?.length) {
				return [];
			}
			const arr: IComputedAbilityDescription[] = [];
			for (let variantIndex = 0; variantIndex < variants.length; variantIndex++) {
				let cached: IComputedAbilityDescription | undefined;
				Object.defineProperty(arr, variantIndex, {
					enumerable: true,
					configurable: true,
					get: () => (cached ??= computeAbilityDescription(champion!, GameAbilityId.build(AbilityType.champion, champion!.id, abilityKey, variantIndex), this)),
				});
			}
			return arr;
		}));
	}
}

function handleRoleQuestItems(items: (IItem | undefined)[], roleQuest?: IChampionRole): void {
	const bootsIndex = items.findIndex((item) => item?.isBoots);
	const boots = items[bootsIndex]!;

	if (boots?.epicness) {
		if (roleQuest === 'mid' && boots.into?.length) {
			items[bootsIndex] = ITEMS[boots.into[0]!];
		} else if (roleQuest !== 'mid' && boots.epicness === 7) {
			items[bootsIndex] = ITEMS[boots.from![0]!];
		}
	}

	if (roleQuest !== 'support') {
		const itemIndexes = items.map((item, index) => (item && UPGRADED_SUPPORT_ITEMS.includes(item.id) ? index : undefined)).filter((index) => index !== undefined);

		for (const index of itemIndexes) {
			items[index] = undefined;
		}
	}
}

export function formatChampionStatValue(statName: IChampionStatName, value: number): number {
	const meta = CHAMPION_STAT_META[statName];
	const multiplier = meta.isPercentage ? 100 : 1;
	return meta.decimal
		? roundNumber(value * multiplier, meta.decimal)
		: /* round variable here before rounding to try and get rid of small floating artifacts like `348.499999994` not being `349` */
			Math.round(roundNumber(value, 3) * multiplier);
}

export function computeItemDescription(item?: IItem, damageSource?: DamageSource<any>, replaceOptions?: IReplaceGameVariablesOptions, slotIndex?: number): IComputedItemDescription | undefined {
	if (!item) {
		return;
	}

	const { subtitleLeft, subtitleRight, tooltipShop, tooltipInventory, extended, footerLeft, keywordDefinitions } = TEXT.items[item.id] || {};
	function getDynamicVariables() {
		return slotIndex !== undefined ? damageSource?.getItemSlotDynamicVariables(slotIndex) : damageSource?.computed.variables.value.items[item!.id];
	}

	const getStats = createLazyGetter(damageSource, (): IComputedItemDescription['stats'] => {
		const stats: IComputedItemDescription['stats'] = Object.entries(item.stats)
			.filter(([statName]) => (statName as IItemStat) !== 'FlatHPRegenMod')
			.sort((a, b) => ITEM_STAT_META[b[0] as IItemStat].order - ITEM_STAT_META[a[0] as IItemStat].order)
			.map(([statName, value]): IComputedItemDescription['stats'][number] => {
				const { displayMultiplier, isPercentage } = ITEM_STAT_META[statName as IItemStat];
				const increasedBy = damageSource?.stats.value?.itemStatIncreases[item.id]?.[statName as IItemStat];
				const baseValue = displayMultiplier ? Math.round(value * displayMultiplier) : isPercentage ? Math.round(value * 100) : value;
				return {
					icon: STAT_ICON[statName as IItemStat],
					statName: statName as IItemStat,
					baseValue,
					totalValue: baseValue + roundNumber(increasedBy ?? 0),
					increasedBy,
				};
			});
		for (const key in damageSource?.stats.value?.itemStatIncreases[item.id] ?? {}) {
			if (!stats.some((stat) => stat.statName === key)) {
				const value = damageSource!.stats.value.itemStatIncreases[item.id]![key as IItemStat] as number;
				stats.push({
					icon: STAT_ICON[key as IItemStat],
					statName: key as IItemStat,
					baseValue: 0,
					totalValue: value,
					increasedBy: value,
				});
			}
		}

		/* dynamic variables not passed as they shouldn't be needed */
		const gp10 = itemVariableValue('GP10', {
			item,
			damageSource,
			isRanged: damageSource?.isRanged.value,
		});
		/* should probably handle the array output (value for melee/ranged) but no item does so as of 26.24 */
		if (typeof gp10.value === 'number') {
			stats.push({
				icon: STAT_ICON.GP10,
				statName: 'GP10',
				baseValue: gp10.value,
				totalValue: gp10.value,
			});
		}

		return stats;
	});

	const getVariablesData = createLazyGetter(damageSource, () => {
		const variables: IComputedItemDescription['variables'] = new Map();
		const unknownVariables: IComputedItemDescription['unknownVariables'] = [];
		const dynamicVariables = getDynamicVariables();
		const isRanged = damageSource?.isRanged.value;
		const modifyVariableFunctions = damageSource?.modifyVariableFunctions.value;
		const params = {
			item,
			dynamicVariables,
			isRanged,
			damageSource,
		};

		const tokens = getItemStaticTooltipTokens(item.id, tooltipShop, tooltipInventory, extended, footerLeft, keywordDefinitions);
		evaluateTooltipTokens(tokens, 'item', params, modifyVariableFunctions, {
			...replaceOptions,
			targetVariables: variables,
			targetUnknownVariables: unknownVariables,
		});

		return { variables, unknownVariables };
	});

	const getTooltipShopData = createLazyGetter(damageSource, () => formatItemDescriptionText(tooltipShop, item, damageSource, getDynamicVariables(), replaceOptions));
	const getTooltipInventoryData = tooltipInventory ? createLazyGetter(damageSource, () => formatItemDescriptionText(tooltipInventory, item, damageSource, getDynamicVariables(), replaceOptions)) : undefined;
	const getTooltipShopExtendedData = tooltipShop ? createLazyGetter(damageSource, () => formatItemDescriptionText(tooltipShop, item, damageSource, getDynamicVariables(), { ...replaceOptions, isExtended: true })) : undefined;
	const getTooltipInventoryExtendedData = tooltipInventory ? createLazyGetter(damageSource, () => formatItemDescriptionText(tooltipInventory, item, damageSource, getDynamicVariables(), { ...replaceOptions, isExtended: true })) : undefined;
	const getExtendedData = extended
		? createLazyGetter(damageSource, () => {
				const { replaced } = additionalItemText(extended, item, damageSource, getDynamicVariables(), { ...replaceOptions, isExtended: true });
				return replaced && replaceGameIcons(replaced);
			})
		: undefined;
	const getFooterLeftData = footerLeft
		? createLazyGetter(damageSource, () => {
				const { replaced, anyExtendedVariables } = additionalItemText(footerLeft, item, damageSource, getDynamicVariables(), replaceOptions);
				return {
					replaced: replaced && replaceGameIcons(replaced),
					anyExtendedVariables,
				};
			})
		: undefined;
	const getFooterLeftExtendedData = footerLeft
		? createLazyGetter(damageSource, () => {
				const { replaced } = additionalItemText(footerLeft, item, damageSource, getDynamicVariables(), { ...replaceOptions, isExtended: true });
				return replaced && replaceGameIcons(replaced);
			})
		: undefined;
	const getKeywordDefinitionsData = keywordDefinitions ? createLazyGetter(damageSource, () => additionalItemText(keywordDefinitions, item, damageSource, getDynamicVariables(), replaceOptions).replaced) : undefined;
	const getIsMasterwork = damageSource
		? createLazyGetter(damageSource, (): boolean => {
				const itemIndex = slotIndex ?? damageSource.items.value.findIndex((sourceItem) => sourceItem?.id === item.id);
				return itemIndex >= 0 ? isMasterworkSlot(damageSource, itemIndex) : false;
			})
		: undefined;

	return {
		item,
		subtitleLeft,
		subtitleRight,
		get variables() {
			return getVariablesData().variables;
		},
		get unknownVariables() {
			return getVariablesData().unknownVariables;
		},
		get stats() {
			return getStats();
		},
		get extended() {
			return getExtendedData?.();
		},
		get footerLeft() {
			return getFooterLeftData?.().replaced;
		},
		get footerLeftExtended() {
			return getFooterLeftExtendedData?.();
		},
		get footerLeftAnyExtendedVInfo() {
			return getFooterLeftData?.().anyExtendedVariables;
		},
		get keywordDefinitions() {
			return getKeywordDefinitionsData?.();
		},
		get tooltipShop() {
			return getTooltipShopData().text;
		},
		get tooltipInventory() {
			return getTooltipInventoryData?.().text;
		},
		get tooltipShopExtended() {
			return getTooltipShopExtendedData?.().text;
		},
		get tooltipInventoryExtended() {
			return getTooltipInventoryExtendedData?.().text;
		},
		get tooltipShopAnyExtendedVInfo() {
			return getTooltipShopData().anyExtendedVariables;
		},
		get tooltipInventoryAnyExtendedVInfo() {
			return getTooltipInventoryData ? getTooltipInventoryData().anyExtendedVariables : getTooltipShopData().anyExtendedVariables;
		},
		get isMasterwork() {
			return getIsMasterwork ? getIsMasterwork() : false;
		},
	};
}

function additionalItemText(
	value: string | undefined,
	item: IItem,
	damageSource: DamageSource | undefined,
	dynamicVariables: IDynamicVariables | undefined,
	replaceOptions?: IReplaceGameVariablesOptions,
): { replaced?: string; anyExtendedVariables?: boolean } {
	if (!value) {
		return {};
	}
	const { replaced, anyExtendedVariables } = replaceGameVariables(
		/* technically unknown here should be noted and an alert should be shown but for now all of them were resolved and if any unknown occur, `updateData` script should report them */
		replaceStringtableVariables(value, TEXT.stringtable).replaced,
		'item',
		{
			item,
			dynamicVariables,
			isRanged: damageSource?.isRanged.value,
			damageSource,
		},
		damageSource?.modifyVariableFunctions.value,
		replaceOptions,
	);

	return { replaced, anyExtendedVariables };
}

const itemStaticTokensCache = new Map<string, IExtractedTooltipToken[]>();

function getItemStaticTooltipTokens(
	itemId: string,
	tooltipShop: ITextData['items'][keyof ITextData['items']]['tooltipShop'],
	tooltipInventory: ITextData['items'][keyof ITextData['items']]['tooltipInventory'],
	extended: string | undefined,
	footerLeft: string | undefined,
	keywordDefinitions: string | undefined,
): IExtractedTooltipToken[] {
	const cached = itemStaticTokensCache.get(itemId);
	if (cached) {
		return cached;
	}

	const expandedTexts: string[] = [];

	function pushSegment(segment: string | undefined, isHeading = false): void {
		if (!segment) {
			return;
		}
		let text = isHeading && segment.includes('Item_Cooldown') ? segment.replace(ITEM_COOLDOWN_REGEX, '') : segment;
		if (text.includes('{{')) {
			text = replaceStringtableVariables(text, TEXT.stringtable).replaced;
		}
		if (text.includes('@')) {
			expandedTexts.push(text);
		}
	}

	function pushSections(sections: ITextData['items'][keyof ITextData['items']]['tooltipShop']): void {
		if (!sections) {
			return;
		}
		for (let i = 0; i < sections.length; i++) {
			const section = sections[i]!;
			pushSegment(section[0], true);
			for (let j = 1; j < section.length; j++) {
				pushSegment(section[j]);
			}
		}
	}

	pushSections(tooltipShop);
	pushSections(tooltipInventory);
	pushSegment(extended);
	pushSegment(footerLeft);
	pushSegment(keywordDefinitions);

	const tokens = extractTooltipTokensFromTexts(expandedTexts);
	itemStaticTokensCache.set(itemId, tokens);
	return tokens;
}

const itemInterestingCache = new Map<string, { itemRef: IItem; dataValuesRef: unknown; itemCalcsRef: unknown; result: boolean }>();

/** statically checks whether an item exposes any interesting or unknown variables in the results table without instantiating a live `DamageSource` description */
export function itemHasInterestingOrUnknownVariables(item: IItem): boolean {
	const cached = itemInterestingCache.get(item.id);
	if (cached && cached.itemRef === item && cached.dataValuesRef === item.dataValues && cached.itemCalcsRef === item.itemCalculations) {
		return cached.result;
	}
	const desc = computeItemDescription(item, undefined, {
		overrideVariables: specificKnownVariables(getItemSpecific(item.id)?.variables),
	});
	let result = Boolean(desc?.unknownVariables.length);
	if (!result && desc) {
		for (const variable of desc.variables.values()) {
			if (!variable.isUninteresting) {
				result = true;
				break;
			}
		}
	}
	itemInterestingCache.set(item.id, { itemRef: item, dataValuesRef: item.dataValues, itemCalcsRef: item.itemCalculations, result });
	return result;
}

interface IAbilityStaticTokensCacheEntry {
	stringtable: Record<string, string>;
	tokens: IExtractedTooltipToken[] | undefined;
}

const abilityVariantStaticTokensCache = new WeakMap<IChampionAbilityVariant, IAbilityStaticTokensCacheEntry>();

function getAbilityVariantStaticTooltipTokens(variant: IChampionAbilityVariant, stringtable: Record<string, string>): IAbilityStaticTokensCacheEntry {
	const cached = abilityVariantStaticTokensCache.get(variant);
	if (cached && cached.stringtable === stringtable) {
		return cached;
	}

	const rawTexts = [variant.tooltip, variant.tooltipExtended, variant.tooltipExtendedBelowLine];
	let isStatic = true;
	const expandedTexts: string[] = [];

	for (let i = 0; i < rawTexts.length; i++) {
		const rawText = rawTexts[i];
		if (!rawText) {
			continue;
		}
		if (rawText.includes('{{')) {
			if (hasDynamicStringtablePlaceholder(rawText, stringtable)) {
				isStatic = false;
				break;
			}
			const replaced = replaceStringtableVariables(rawText, stringtable).replaced;
			if (replaced.includes('@')) {
				expandedTexts.push(replaced);
			}
		} else if (rawText.includes('@')) {
			expandedTexts.push(rawText);
		}
	}

	const entry: IAbilityStaticTokensCacheEntry = {
		stringtable,
		tokens: isStatic ? extractTooltipTokensFromTexts(expandedTexts) : undefined,
	};
	abilityVariantStaticTokensCache.set(variant, entry);
	return entry;
}

const allChampionAbilitiesVariantsCache = new WeakMap<IChampion, [IChampionAbilityVariant, IChampionAbilityKey, variantIndex: number][]>();

function allChampionAbilitiesVariants(champion?: IChampion): [IChampionAbilityVariant, IChampionAbilityKey, variantIndex: number][] {
	if (!champion) {
		return [];
	}
	let cached = allChampionAbilitiesVariantsCache.get(champion);
	if (!cached) {
		cached = [];
		for (const abilityKey in champion.abilities) {
			const variants = champion.abilities[abilityKey as IChampionAbilityKey].variants;
			for (let i = 0; i < variants.length; i++) {
				cached.push([variants[i]!, abilityKey as IChampionAbilityKey, i]);
			}
		}
		allChampionAbilitiesVariantsCache.set(champion, cached);
	}
	return cached;
}

function resolveStaticTextOverride(override: IStaticTextOverride | undefined, raw: string | undefined, champion: IChampion): string | undefined {
	return override === undefined ? raw : typeof override === 'function' ? override(raw, champion) : override;
}

export function getChampionAbilityStaticName(champion: IChampion, abilityKey: IChampionAbilityKey, variantIndex: number, championSpecific: IChampionSpecific<any> | undefined = getLoadedChampionSpecific(champion.id)): string {
	const ability = champion.abilities[abilityKey];
	const variant = ability.variants[variantIndex]!;
	const rawName = resolveStaticTextOverride(championSpecific?.[abilityKey]?.[variantIndex]?.staticTextOverrides?.name, variant.name ?? ability.variants[0]!.name!, champion)!;
	return replaceStringtableVariables(rawName, champion.stringtable, championKnownVariables(championSpecific, abilityKey, variantIndex)).replaced;
}

export function computeAbilityDescription(champion: IChampion, gameAbilityId: IChampionAbilityId, damageSource?: DamageSource, replaceOptions?: IReplaceGameVariablesOptions, abilityLevel?: number): IComputedAbilityDescription {
	const ability = champion.abilities[gameAbilityId.abilityKey];
	const variant = ability.variants[gameAbilityId.abilityVariantIndex]!;
	const abilitySpecific = getLoadedChampionSpecific(champion.id)?.[gameAbilityId.abilityKey];
	const staticTextOverrides = abilitySpecific?.[gameAbilityId.abilityVariantIndex]?.staticTextOverrides;
	const displayOverrides = !damageSource ? staticTextOverrides : undefined;
	const variantName = resolveStaticTextOverride(displayOverrides?.name, variant.name ?? ability.variants[0]!.name!, champion)!;
	const variantTooltip = resolveStaticTextOverride(displayOverrides?.tooltip, variant.tooltip, champion);
	const variantTooltipExtended = resolveStaticTextOverride(displayOverrides?.tooltipExtended, variant.tooltipExtended, champion);
	const variantTooltipExtendedBL = resolveStaticTextOverride(displayOverrides?.tooltipExtendedBelowLine, variant.tooltipExtendedBelowLine, champion);

	function getAbilityLevel(): number | undefined {
		return abilityLevel ?? (gameAbilityId.abilityKey !== 'passive' ? damageSource?.abilityLevels.value[gameAbilityId.abilityKey] || 1 : undefined);
	}
	function getAllVariants() {
		return damageSource?.champion.value === champion ? damageSource.allAbilityVariants.value : allChampionAbilitiesVariants(champion);
	}
	function getDynamicVariables() {
		return damageSource?.champion.value?.id === champion.id ? damageSource.computed.variables.value.abilities[gameAbilityId.abilityKey][gameAbilityId.abilityVariantIndex] : undefined;
	}

	const getNameData = createLazyGetter(damageSource, () => replaceStringtableVariables(variantName, champion.stringtable, replaceOptions?.overrideVariables ?? getDynamicVariables()));

	const getVariablesData = createLazyGetter(damageSource, () => {
		const variables: IComputedAbilityDescription['variables'] = new Map();
		const unknownVariables: IComputedAbilityDescription['unknownVariables'] = [];
		const dynamicVariables = getDynamicVariables();
		const allVariants = getAllVariants();
		const currentAbilityLevel = getAbilityLevel();
		const modifyVariableFunctions = damageSource?.modifyVariableFunctions.value;
		const stringtableDynamicVars = replaceOptions?.overrideVariables ?? dynamicVariables;
		const params = {
			abilityKey: gameAbilityId.abilityKey,
			abilityVariant: variant,
			dynamicVariables,
			abilityLevel: currentAbilityLevel,
			allAbilitiesVariants: allVariants,
			damageSource,
			champion,
		};

		const varTooltip = resolveStaticTextOverride(staticTextOverrides?.tooltip, variant.tooltip, champion);
		const varTooltipExtended = resolveStaticTextOverride(staticTextOverrides?.tooltipExtended, variant.tooltipExtended, champion);
		const varTooltipExtendedBL = resolveStaticTextOverride(staticTextOverrides?.tooltipExtendedBelowLine, variant.tooltipExtendedBelowLine, champion);
		const hasVarTextOverride = varTooltip !== variant.tooltip || varTooltipExtended !== variant.tooltipExtended || varTooltipExtendedBL !== variant.tooltipExtendedBelowLine;
		const tokens =
			(!hasVarTextOverride ? getAbilityVariantStaticTooltipTokens(variant, champion.stringtable).tokens : undefined) ??
			extractTooltipTokensFromTexts(
				[varTooltip, varTooltipExtended, varTooltipExtendedBL].map((rawText) => (rawText && rawText.includes('{{') ? replaceStringtableVariables(rawText, champion.stringtable, stringtableDynamicVars).replaced : rawText)),
			);
		evaluateTooltipTokens(tokens, 'championAbility', params, modifyVariableFunctions, {
			...replaceOptions,
			targetVariables: variables,
			targetUnknownVariables: unknownVariables,
		});

		return { variables, unknownVariables };
	});

	function resolveVariantText(rawText: string, extraOptions?: IReplaceGameVariablesOptions) {
		return abilityVariantText(
			getAllVariants(),
			rawText,
			gameAbilityId.abilityKey,
			variant,
			getDynamicVariables(),
			getAbilityLevel(),
			champion.stringtable,
			damageSource,
			extraOptions ? { ...replaceOptions, ...extraOptions } : replaceOptions,
			champion,
		);
	}

	const getTooltipData = createLazyGetter(damageSource, () => resolveVariantText(variantTooltip || '<unknown>UNKNOWN</unknown>'));

	const getTooltipExtendedData = createLazyGetter(damageSource, () => {
		const rawExtended = variantTooltipExtended ?? (getTooltipData().anyExtendedVariables ? variantTooltip : '') ?? '';
		if (!rawExtended) {
			return EMPTY_ABILITY_VARIANT_TEXT_RV;
		}
		return resolveVariantText(rawExtended, { isExtended: true });
	});

	const getTooltipExtendedBLData = variantTooltipExtendedBL ? createLazyGetter(damageSource, () => resolveVariantText(variantTooltipExtendedBL, { isExtended: true })) : undefined;

	const getCooldownData = createLazyGetter(damageSource, () => {
		const currentAbilityLevel = getAbilityLevel();
		const cooldown = variant.cooldownTime === null ? null : variant.cooldownTime?.[currentAbilityLevel ?? 1];
		const cdr = gameAbilityId.abilityKey === 'passive' ? 1 : (damageSource?.abilityVariantsCDR.value[gameAbilityId.abilityKey][gameAbilityId.abilityVariantIndex] ?? 1);
		const calculatedCd = abilitySpecific?.calculateCd?.(cooldown, cdr, variant, currentAbilityLevel, damageSource);
		const reducedCd = calculatedCd !== undefined ? calculatedCd : cooldown !== undefined && cooldown !== null ? cooldown * cdr : cooldown;

		let ammoRecharge: number | undefined;
		if (abilitySpecific?.cdIsAmmo) {
			const value = variant.ammoRechargeTime?.[currentAbilityLevel || 1];
			if (value !== undefined) {
				ammoRecharge = value && roundNumber(value * cdr);
			} else {
				console.warn('[DamageSource computeAbilityDescription] ability wanted ammo recharge but not found on variant', gameAbilityId, variant);
				ammoRecharge = Number.NaN;
			}
		}

		const isUnknown = (reducedCd === undefined && gameAbilityId.abilityKey !== 'passive') || Number.isNaN(reducedCd) || Number.isNaN(ammoRecharge);

		return {
			cooldown: reducedCd && roundNumber(reducedCd, 2),
			rawCooldown: cooldown,
			cdr,
			ammoRecharge,
			isUnknown,
		};
	});

	const getAbilityLevelVarsData = createLazyGetter(damageSource, () => {
		const currentAbilityLevel = getAbilityLevel();
		const dynamicVariables = getDynamicVariables();
		const allVariants = getAllVariants();
		const lastExtendedVariableIndex = ability.maxLevel + 1;
		let anyUnknown: boolean | number = false;

		let abilityLevelVars: IComputedAbilityDescription['abilityLevelVars'] | undefined = variant.abilityLevelVars?.map((levelVar) => {
			if (damageSource?.isResultsCopy) return { name: '' };

			let isNameUnknown = false;
			let name;
			if (levelVar.nameOverride) {
				name = champion.stringtable[levelVar.nameOverride]?.replaceAll(':', '');
				if (!name) {
					isNameUnknown = true;
				}
			}
			name ??= levelVar.name;

			const { replaced: stringtableReplaced, unknownStringtableVariables } = replaceStringtableVariables(name, champion.stringtable, replaceOptions?.overrideVariables ?? dynamicVariables);
			const { replaced: variableReplaced, unknownVariables } = replaceGameVariables(stringtableReplaced, 'championAbility', {
				abilityKey: gameAbilityId.abilityKey,
				abilityVariant: variant,
				allAbilitiesVariants: allVariants,
				damageSource,
				dynamicVariables,
				champion,
			});
			name = variableReplaced;
			anyUnknown ||= unknownStringtableVariables.size || unknownVariables.length;

			let values = getTooltipData().variablesAllValues.get(name) ?? getTooltipExtendedData().variablesAllValues.get(name);
			if (!values) {
				const resolvedVar = championAbilityVariableValue(
					levelVar.name,
					{
						abilityVariant: variant,
						allAbilitiesVariants: allVariants,
						abilityKey: gameAbilityId.abilityKey,
						abilityLevel: currentAbilityLevel,
						damageSource,
					},
					replaceOptions?.overrideVariables,
				);

				if (resolvedVar.allValues?.every((value) => typeof value === 'string')) {
					values = resolvedVar.allValues as string[];
				} else if (resolvedVar.allValues?.every((value) => typeof value === 'number')) {
					values = resolvedVar.allValues as number[];
					if (levelVar.multiplier && !resolvedVar.multiplier) {
						values = values.map((value) => roundNumber((value as number) * levelVar.multiplier!));
					}
					if (levelVar.isPercentage && !resolvedVar.isPercentage) {
						values = formatPercentageValues(values);
					}
				} else if (resolvedVar.allValues) {
					console.warn("[DamageSource computeAbilityDescription] resolved level variable but some of its values aren't numbers", levelVar, resolvedVar);
				}
			} else if (levelVar.isPercentage && values.some((value) => typeof value !== 'string')) {
				values = formatPercentageValues(values);
			}

			return {
				name,
				values: values?.slice(1, lastExtendedVariableIndex),
				isNameUnknown,
			};
		});

		const { cooldown: reducedCd, rawCooldown: cooldown, cdr } = getCooldownData();
		if (champion.id !== 'TargetDummy' && reducedCd !== null && (cooldown || abilitySpecific?.calculateCd) && gameAbilityId.abilityKey !== 'passive') {
			const firstCd = variant.cooldownTime?.[1];
			let cooldownVaries = false;
			for (let i = 2; i < lastExtendedVariableIndex; i++) {
				cooldownVaries ||= firstCd !== variant.cooldownTime?.[i];
			}
			if (cooldownVaries || abilitySpecific?.calculateCd) {
				abilityLevelVars ??= [];
				const values = (variant.cooldownTime?.slice(1, lastExtendedVariableIndex) ?? Array.from({ length: lastExtendedVariableIndex })).map((v, i) =>
					roundNumber(abilitySpecific?.calculateCd?.(v, cdr, variant, i + 1, damageSource) ?? v * cdr, 2),
				);
				if (cooldownVaries || values[0] !== values[1]) {
					abilityLevelVars.push({
						name: 'Cooldown',
						values,
					});
				}
			}
		}

		return { abilityLevelVars, anyUnknown };
	});

	const getAnyUnknownVariables = createLazyGetter(damageSource, (): boolean | number => {
		const tooltipData = getTooltipData();
		const tooltipExtendedData = getTooltipExtendedData();
		const tooltipExtendedBLData = getTooltipExtendedBLData?.() ?? EMPTY_ABILITY_VARIANT_TEXT_RV;
		return (
			getNameData().unknownStringtableVariables.size ||
			tooltipData.unknownSV.size ||
			tooltipData.unknownV.length ||
			tooltipExtendedData.unknownSV.size ||
			tooltipExtendedData.unknownV.length ||
			tooltipExtendedBLData.unknownSV.size ||
			tooltipExtendedBLData.unknownV.length ||
			getCooldownData().isUnknown ||
			getAbilityLevelVarsData().anyUnknown
		);
	});

	const getIsDisabled = damageSource && abilitySpecific?.isDisabled ? createLazyGetter(damageSource, () => abilitySpecific.isDisabled!(damageSource)) : undefined;

	const isDynamicImage = Array.isArray(variant.image) && Boolean(abilitySpecific?.abilityImgVariantIndex && damageSource);
	const staticImage = !isDynamicImage ? (typeof variant.image === 'string' ? variant.image : (variant.image?.[0] ?? '')) : undefined;
	const getDynamicImage = isDynamicImage
		? createLazyGetter(damageSource, (): string => {
				if (!damageSource!.isLoading.value) {
					const [getValue, getIndex] = abilitySpecific!.abilityImgVariantIndex!;
					return variant.image[getIndex(getValue(damageSource!))] ?? variant.image[0]!;
				}
				return variant.image[0]!;
			})
		: undefined;

	return {
		gameAbilityId,
		partype: champion.partype,
		variant,
		get name() {
			return getNameData().replaced;
		},
		get tooltip() {
			return getTooltipData().replaced;
		},
		get tooltipExtended() {
			return getTooltipExtendedData().replaced;
		},
		get tooltipExtendedBelowLine() {
			return getTooltipExtendedBLData ? getTooltipExtendedBLData().replaced : '';
		},
		get anyUnknownVariables() {
			return getAnyUnknownVariables();
		},
		get cooldown() {
			return getCooldownData().cooldown;
		},
		get ammoRecharge() {
			return getCooldownData().ammoRecharge;
		},
		get cost() {
			return variant.mana === null || abilitySpecific?.noCost ? null : variant.mana?.[getAbilityLevel() ?? 1];
		},
		get abilityLevel() {
			return getAbilityLevel();
		},
		get abilityLevelVars() {
			return getAbilityLevelVarsData().abilityLevelVars;
		},
		get variables() {
			return getVariablesData().variables;
		},
		get unknownVariables() {
			return getVariablesData().unknownVariables;
		},
		get anyExtendedVariableInfo() {
			return getTooltipData().anyExtendedVariables || getTooltipExtendedData().anyExtendedVariables || (getTooltipExtendedBLData ? getTooltipExtendedBLData().anyExtendedVariables : false);
		},
		get isDisabled() {
			return getIsDisabled?.();
		},
		get image() {
			return staticImage ?? getDynamicImage!();
		},
	};
}

/** for returning without creating new objects */
const EMPTY_ABILITY_VARIANT_TEXT_RV: ReturnType<typeof abilityVariantText> = {
	replaced: '',
	unknownSV: new Map(),
	unknownV: [],
	variablesAllValues: new Map(),
	variables: new Map(),
	anyExtendedVariables: false,
};

function abilityVariantText(
	allAbilitiesVariants: UnwrapRef<DamageSource['allAbilityVariants']>,
	value: string,
	abilityKey: IChampionAbilityKey,
	abilityVariant: IChampionAbilityVariant,
	dynamicVariables?: IDynamicVariables,
	abilityLevel?: number,
	/** champion's stringtable */
	stringtable?: Record<string, string>,
	damageSource?: DamageSource,
	replaceOptions?: IReplaceGameVariablesOptions,
	champion?: IChampion,
): {
	replaced: string;
	unknownSV: IReplaceStringtableVariablesRV['unknownStringtableVariables'];
	unknownV: IReplaceGameVariablesRV['unknownVariables'];
	variablesAllValues: IReplaceGameVariablesRV['variablesAllValues'];
	variables: IReplaceGameVariablesRV['variables'];
	anyExtendedVariables: IReplaceGameVariablesRV['anyExtendedVariables'];
} {
	const { replaced: stringtableReplaced, unknownStringtableVariables } = replaceStringtableVariables(value, stringtable, replaceOptions?.overrideVariables ?? dynamicVariables);

	const { replaced, unknownVariables, variablesAllValues, variables, anyExtendedVariables } = replaceGameVariables(
		stringtableReplaced,
		'championAbility',
		{
			abilityKey,
			abilityVariant,
			dynamicVariables,
			abilityLevel,
			allAbilitiesVariants,
			damageSource,
			champion,
		},
		damageSource?.modifyVariableFunctions.value,
		replaceOptions,
	);

	return {
		replaced: replaceGameIcons(replaced),
		unknownSV: unknownStringtableVariables,
		unknownV: unknownVariables,
		variablesAllValues,
		variables,
		anyExtendedVariables,
	};
}

export interface IComputedEffectDescription {
	description: string;
	/**
	 * for summoner spell effects. Contains something that can be used by the champion ability hover tooltip to display the whole summoner spell's description - a different thing from the effect's description
	 * see @lolcalc/data's effect.json. Something like `summonerHaste` has a similar data structure to a champion ability
	 */
	championAbilityLikePrecomputedDescription?: IComputedAbilityDescription;
}

export function computeEffectDescription(effectObjectName: EffectObjectName, damageSource?: DamageSource, replaceOptions?: IReplaceGameVariablesOptions): IComputedEffectDescription {
	const source = (EFFECTS as TEffects)[effectObjectName];
	if ('stringtable' in source) {
		return {
			description: EFFECTS_STRINGTABLE[source.stringtable]!,
		};
	} else if ('objectName' in source) {
		let championAbilityLikePrecomputedDescription: IComputedAbilityDescription | undefined;

		if ('tooltip' in source) {
			const { replaced: stringtableReplaced, unknownStringtableVariables } = replaceStringtableVariables(source.tooltip, EFFECTS_STRINGTABLE);
			const params = {
				abilityKey: 'passive' as const,
				abilityVariant: source,
				damageSource,
				isRanged: damageSource?.isRanged.value,
			};

			const tooltip = replaceGameVariables(stringtableReplaced, 'championAbility', params, undefined, replaceOptions);
			const tooltipExtended = tooltip.anyExtendedVariables ? replaceGameVariables(stringtableReplaced, 'championAbility', params, undefined, { ...replaceOptions, isExtended: true }) : tooltip;

			championAbilityLikePrecomputedDescription = {
				/* not expected to be used, filling it with dummy id */
				gameAbilityId: GameAbilityId.build(AbilityType.champion, 'TargetDummy', 'passive', 0),
				name: source.name,
				tooltip: replaceGameIcons(tooltip.replaced),
				tooltipExtended: replaceGameIcons(tooltipExtended.replaced),
				tooltipExtendedBelowLine: '',
				unknownVariables: [],
				variables: new Map(),
				variant: source,
				cooldown: source.cooldownTime[1],
				anyUnknownVariables: unknownStringtableVariables.size || tooltip.unknownVariables.length || tooltipExtended.unknownVariables.length,
				anyExtendedVariableInfo: tooltip.anyExtendedVariables,
				image: source.image,
			};
		}

		return {
			description: source.description,
			championAbilityLikePrecomputedDescription,
		};
	} else {
		return {
			description: source.description!,
		};
	}
}

function parseStringifiedRunePathSlots(data: string): ([slotIndex: number, slotOptionIndex: number] | undefined)[] {
	const rv: ([number, number] | undefined)[] = [];

	for (let i = 0; i + 1 < data.length; i += 2) {
		const parsedSlotIndex = Number.parseInt(data[i]!);
		const parsedOptionIndex = Number.parseInt(data[i + 1]!);

		if (Number.isNaN(parsedSlotIndex) || Number.isNaN(parsedOptionIndex)) {
			continue;
		}

		rv.push([parsedSlotIndex, parsedOptionIndex]);
	}

	return rv;
}

function formatItemDescriptionText(
	value: ITextData['items'][keyof ITextData['items']]['tooltipShop'],
	item: IItem,
	damageSource: DamageSource | undefined,
	dynamicVariables: IDynamicVariables | undefined,
	replaceOptions?: IReplaceGameVariablesOptions,
): {
	text: [string, ...string[]][] | undefined;
	anyExtendedVariables: boolean;
} {
	let anyExtendedVariables = false;
	const isRanged = damageSource?.isRanged.value;
	const modifyVariableFunctions = damageSource?.modifyVariableFunctions.value;
	const params = {
		item,
		dynamicVariables,
		isRanged,
		damageSource,
	};

	function formatSegment(rawText: string): string {
		/* technically, any unknown variables here should be noted, and an alert should be shown but for now all of them were resolved and if any unknowns appear, `updateData` script should report them */
		const { replaced: stringtableReplaced } = replaceStringtableVariables(rawText, TEXT.stringtable);
		const { replaced, anyExtendedVariables: segmentAnyExtendedVariables } = replaceGameVariables(stringtableReplaced, 'item', params, modifyVariableFunctions, replaceOptions);
		anyExtendedVariables ||= segmentAnyExtendedVariables;
		return replaceGameIcons(replaced);
	}

	return {
		text: value?.map(([heading, ...paragraphs]) => {
			const preparedHeading = heading!
				.replace(ITEM_COOLDOWN_REGEX, () => {
					const { value: cooldownValue } = itemVariableValue('Cooldown', params);
					return `${ICON_COOLDOWN_IMG}(${cooldownValue || '<unknown>UNKNOWN</unknown>'}s<span> cooldown</span>)`;
				})
				.replace('(', '<span>(')
				.replace(')', ')</span>');
			return [formatSegment(preparedHeading), ...paragraphs.map(formatSegment)];
		}),
		anyExtendedVariables,
	};
}

function computeAppliedEffect(self: DamageSource, effect: IDamageSourceEffect): IComputedAppliedEffect {
	const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effect.abilityId.id]!;

	const rv: IComputedAppliedEffect = {
		abilityId: effect.abilityId,
		imgData: ['', 0],
		isActive: self._createComputed<number | undefined>(() => effect.data.value[0]),
		specific,
		source: effect.source,
	};

	if (specific.variables) {
		rv.resultVariables = self._createComputed(() => computeEffectResultVariables(self, effect.abilityId.id)!);
	}

	if (!self.isResultsCopy) {
		rv.imgText = self._createComputed<string | number | undefined>(() => specific.imgText?.(effect.data.value, self));
		rv.maxValue = specific.deriveProgressValue ? 100 : specific.maxValue;

		gameAbilityImage(specific.sourceAbility).then((value) => {
			rv.imgData = value;
			triggerRef(self.computed.effects);
		});
	}

	return rv;
}

const EFFECT_VARIABLE_SELF_TARGET_TYPES = new Set<VariableType>([VariableType.affectedByTenacity, VariableType.affectedBySlowResist]);

export interface IComputeEffectResultVariablesOptions {
	/** when `true`, externally granted damage effects (e.g. Lulu Pix, Ivern W) use the recipient's (`self`) damage multipliers and penetration instead of the effect caster's (`effect.source`), matching in-game killing-blow credit redirection. Defaults to `false` (caster-owned, matching all non-killing hits). */
	killingBlow?: boolean;
}

export function computeEffectResultVariables(self: DamageSource, effectObjectName: EffectObjectName, options?: IComputeEffectResultVariablesOptions): IReplaceGameVariablesRV['variables'] | undefined {
	const specific = (EFFECT_SPECIFICS as IHypotheticalEffectSpecifics)[effectObjectName];
	if (!specific?.variables) {
		return;
	}

	const effectSource = !options?.killingBlow && !specific.isAppliedBySelf?.(self) ? self.getEffect(effectObjectName)?.[0]?.source.value : undefined;
	const vars = calculateDynamicVariables(self, self.calculationDamageTarget.value, specific.variables);
	return new Map(
		vars?.values
			? (Object.entries(vars.values)
					.filter(([, value]) => value !== undefined)
					.map(([variableName, value]) => {
						let baseValue: IVariableValueResult['value'];
						const rawModifyMeta = specific.variables!.meta?.[variableName]?.modifyMeta;
						const modifyMeta: IVariableModifyMeta = {
							source: 'custom',
							...(typeof rawModifyMeta === 'function' ? rawModifyMeta({ damageSource: self } as any) : rawModifyMeta),
						};
						const varType = specific.variables!.meta?.[variableName]?.type;
						let modifyVariableFunctions = varType && self.effectVariablesModifyFunctions.value[varType];
						if (self.isResultsCopy && effectSource && effectSource !== self && varType && !EFFECT_VARIABLE_SELF_TARGET_TYPES.has(varType)) {
							const globalFn = GLOBAL_MODIFY_VARIABLE_FNS[varType];
							if (globalFn) {
								const rest = modifyVariableFunctions ? modifyVariableFunctions.slice(1) : [];
								/* on non-killing hits (default in lolcalc), ally-granted damage buffs use the effect caster's multipliers and penetration. */
								modifyVariableFunctions = [(val, meta) => globalFn(val, meta, effectSource, self.calculationDamageTarget.value), ...rest];
							}
						}

						if (Array.isArray(value)) {
							console.error('[DamageSource computeEffectResultVariables] unexpected computed variable array value', effectObjectName, variableName, value);
						} else {
							const clonedValue: IVariableValueResult = typeof value === 'object' ? { ...value, value: Array.isArray(value.value) ? [...value.value] : value.value } : { value };
							if (modifyVariableFunctions) {
								if (Array.isArray(clonedValue.value)) {
									baseValue = [clonedValue.value[0], clonedValue.value[1]];
									if (typeof clonedValue.value[0] === 'number') {
										clonedValue.value[0] = applyModifyVariableFns(clonedValue.value[0], modifyVariableFunctions, modifyMeta);
									}
									if (typeof clonedValue.value[1] === 'number') {
										clonedValue.value[1] = applyModifyVariableFns(clonedValue.value[1], modifyVariableFunctions, modifyMeta);
									}
								} else {
									baseValue = clonedValue.value;
									if (typeof clonedValue.value === 'number') {
										clonedValue.value = applyModifyVariableFns(clonedValue.value, modifyVariableFunctions, modifyMeta);
									}
								}
							}

							return [
								variableName,
								Object.assign(clonedValue, {
									meta: specific.variables!.meta?.[variableName],
									modifyMeta,
									baseValue,
								} satisfies Partial<IReplacedGameVariable>),
							];
						}
						return [
							variableName,
							Object.assign({ ...value }, {
								meta: specific.variables!.meta?.[variableName],
								modifyMeta,
								baseValue,
							} satisfies Partial<IReplacedGameVariable>),
						];
					}) as [string, IReplacedGameVariable][])
			: undefined,
	);
}

const dragonStaticTokensCache = new Map<string, { raw: string; tokens: IExtractedTooltipToken[] }>();

export function computeDragonAbilityDescription(dragon: IDragonName, type: 'stack' | 'soul', damageSource?: DamageSource, checkIfValid = false, replaceOptions?: IReplaceGameVariablesOptions): IComputedDragonAbilityDescription {
	const ability = MISC.dragons[dragon][type] as IChampionAbilityVariant;
	const string = TEXT.dragons[dragon][type];
	const isStack = type === 'stack';
	const allAbilitiesVariants = [MISC.dragons[dragon].stack && [MISC.dragons[dragon].stack, 'passive', 0], MISC.dragons[dragon].soul && [MISC.dragons[dragon].soul, 'passive', 0]].filter(Boolean) as UnwrapRef<
		DamageSource['allAbilityVariants']
	>;

	const getStringtableData = createLazyGetter(undefined, () => replaceStringtableVariables(string));
	function getParams() {
		return {
			abilityKey: 'passive' as const,
			abilityVariant: ability,
			allAbilitiesVariants,
			isRanged: damageSource?.isRanged.value,
			damageSource,
			dynamicVariables: damageSource?.dragonSoul.value === dragon ? damageSource.computed.variables.value.dragonSoulAbility : undefined,
		};
	}

	const getVariablesData = createLazyGetter(damageSource, () => {
		const cacheKey = `${dragon}:${type}`;
		let cached = dragonStaticTokensCache.get(cacheKey);
		if (!cached || cached.raw !== string) {
			const { replaced: stringtableReplaced } = getStringtableData();
			cached = { raw: string, tokens: extractTooltipTokensFromTexts([stringtableReplaced]) };
			dragonStaticTokensCache.set(cacheKey, cached);
		}
		return evaluateTooltipTokens(cached.tokens, 'championAbility', getParams(), damageSource?.modifyVariableFunctions.value, { ...replaceOptions, defaultDamageSourceKind: 'dragon' });
	});

	const getTextData = createLazyGetter(damageSource, () => {
		const { replaced: stringtableReplaced, unknownStringtableVariables } = getStringtableData();
		const { replaced, unknownVariables, anyExtendedVariables } = replaceGameVariables(stringtableReplaced, 'championAbility', getParams(), damageSource?.modifyVariableFunctions.value, {
			...replaceOptions,
			defaultDamageSourceKind: 'dragon',
		});
		return {
			text: replaceGameIcons(replaced),
			anyUnknownVariables: unknownStringtableVariables.size || unknownVariables.length,
			anyExtendedVariables,
		};
	});

	const getTextExtended = createLazyGetter(damageSource, (): string | undefined => {
		if (!getTextData().anyExtendedVariables) {
			return undefined;
		}
		const { replaced: stringtableReplaced } = getStringtableData();
		const { replaced: extendedReplaced } = replaceGameVariables(stringtableReplaced, 'championAbility', getParams(), damageSource?.modifyVariableFunctions.value, {
			...replaceOptions,
			isExtended: true,
			defaultDamageSourceKind: 'dragon',
		});
		return extendedReplaced ? replaceGameIcons(extendedReplaced) : undefined;
	});

	const getInvalidMessage = checkIfValid
		? createLazyGetter(damageSource, (): string | undefined => {
				if (isStack) {
					if (damageSource?.dragonStacksInvalid.value) {
						return damageSource.dragonStacksInvalid.value === 1 ? 'Only 1 dragon type can be repeated' : 'There can be only 3 different dragon types';
					}
				} else if (damageSource?.dragonSoulInvalid.value) {
					return 'Soul needs at least 4 total and 2 matching stacks';
				}
				return undefined;
			})
		: undefined;

	return {
		dragon,
		type,
		title: `${dragon} ${isStack ? 'Dragon' : 'Soul'}`,
		get text() {
			return getTextData().text;
		},
		get textExtended() {
			return getTextExtended();
		},
		get invalidMessage() {
			return getInvalidMessage?.();
		},
		get variables() {
			return getVariablesData().variables;
		},
		get unknownVariables() {
			return getVariablesData().unknownVariables;
		},
		get anyUnknownVariables() {
			return getTextData().anyUnknownVariables;
		},
		get anyExtendedVariables() {
			return getTextData().anyExtendedVariables;
		},
	};
}

function groupCalculateStatsHooks(target: ICalculateStatsGroupedHooks, hookSource?: { calculateHooks?: ICalculateChampionStatsHookSource }): ICalculateStatsGroupedHooks {
	if (hookSource?.calculateHooks) {
		for (const hook in hookSource.calculateHooks) {
			target[hook as keyof ICalculateChampionStatsHookSource] ??= [];
			target[hook as keyof ICalculateChampionStatsHookSource]!.push(hookSource.calculateHooks[hook as keyof ICalculateChampionStatsHookSource]!);
		}
	}
	return target;
}

type TLookupOr<Obj, K, Fallback> = K extends keyof Obj ? Obj[K] : Fallback;

type TDamageSourceInternalData<Id extends IChampionId | undefined> = 0 extends 1 & Id ? IDamageSourceInternalDataBase & Record<string, any> : IDamageSourceInternalDataBase & TLookupOr<IChampionInternalDataMap, Id, unknown>;

interface IDamageSourceInternalDataBase {
	_watchHandles?: WatchHandle[];
}

interface IDamageSourceInternalDataProvider<Id extends IChampionId | undefined = undefined, RV = any> {
	/**
	 * returns the `internalData.value` for specific `DamageSource`'s champion
	 * should reuse the existing `DamageSource.internalData` to set the values (for cloning)
	 * and expects the previous `internalData` values to be of correct type (from parsing stringified state), as in `DamageSource.fromStringifiedData` should ensure the values are parsed (but not validated/clamped, that's done by the `setupData`)
	 */
	setupData?: (self: DamageSource<Id>) => RV & IDamageSourceInternalDataBase;
}

interface IDamageSourceInternalPropertyDataProvider {
	/**
	 * same as `IDamageSourceInternalDataProvider.setupData` for `DamageSource.internalItemData` / `DamageSource.internalDragonData`
	 * the return value is used only for types, function updates the internal data properties directly (multiple items/dragons need to be able to set it)
	 *
	 * `internalDataProperties` should contain all of the properties set up by this for cleanup by a watcher in `DamageSource` when removed
	 */
	setupData: (self: DamageSource) => any;
	/** the properties `setupData` uses, needed for cleanup */
	internalDataProperties: string[];
}

export type IProviderGroupInternalPropertyData =
	| {
			setupData?: never;
			internalDataProperties?: never;
	  }
	| IDamageSourceInternalPropertyDataProvider;

export type IProviderGroupDataSetup<Id extends IChampionId | undefined = undefined, RV = any> = { setupData?: never } | IDamageSourceInternalDataProvider<Id, RV>;

interface IAbilityImageTextProvider {
	/**
	 * text on the item's image, like current heartsteel/mejai stacks
	 */
	imgText: (damageSource: DamageSource, dataProperty?: any) => string | number | undefined;
	/** sr only label for the shown image text */
	imgTextLabel: string;
}

export type IProviderGroupImageText =
	| {
			imgText?: never;
			imgTextLabel?: never;
	  }
	| IAbilityImageTextProvider;

export interface IDamageSourceEffect<T extends IEffectAbilityId = IEffectAbilityId> {
	abilityId: T;
	/** any effect data, stored in array like `[carve: number]` for easier stringifying/parsing */
	data: Ref<IEffectDataOf<T['id']>>;
	/** the source that's applying the effect */
	source: ShallowRef<DamageSource | undefined>;
	/**
	 * the champion to be used in effect's calculations - expected to be set in DamageSource.addEffect when effect's source ability is a champion one
	 * promise is typed with `{ id?: string }` to not have to cast it as any in places where it's just checking for champion
	 */
	champion: ShallowRef<IChampion | (Promise<IChampion> & { id?: IChampionId }) | undefined>;
	/** will be called in `DamageSource.getWatchable` applied effects callback. Use when the effect value changes based on something directly in its source */
	watch?: (effect: IDamageSourceEffect) => string | number | undefined;
}

export interface IComputedAbilityDescription {
	gameAbilityId: IChampionAbilityId;
	name: string;
	tooltip: string;
	/** will be empty if there are no extended variables in normal `tooltip` and the game data itself doesn't have it/is identical to normal `tooltip` */
	tooltipExtended: string;
	tooltipExtendedBelowLine: string;
	anyUnknownVariables: boolean | number;
	/** if `null`, cd element won't be shown in the hover tooltip */
	cooldown?: number | null;
	/** will try to be resolved if ability variant specific's `cdIsAmmo` is `true`. Displayed next to the `cooldown` */
	ammoRecharge?: number;
	/** if `null`, cost element won't be shown in the hover tooltip */
	cost?: number | null;
	partype?: string;
	abilityLevel?: number;
	/** from `IChampionAbilityVariant.abilityLevelVars` */
	abilityLevelVars?: {
		name: string;
		values?: (string | number)[];
		isNameUnknown?: boolean;
	}[];
	variables: IReplaceGameVariablesRV['variables'];
	unknownVariables: IReplaceGameVariablesRV['unknownVariables'];
	variant: IChampionAbilityVariant;
	/** see original type's docs */
	anyExtendedVariableInfo: IReplaceGameVariablesRV['anyExtendedVariables'];
	/** check `IChampionAbilitySpecific.isDisabled` */
	isDisabled?: boolean | number;
	image: string;
}

export interface IComputedItemDescription extends Pick<ITextData['items'][keyof ITextData['items']], 'subtitleLeft' | 'subtitleRight' | 'tooltipShop' | 'tooltipInventory' | 'extended' | 'footerLeft' | 'keywordDefinitions'> {
	item: IItem;
	stats: {
		icon: (typeof STAT_ICON)[keyof typeof STAT_ICON];
		statName: IItemStat;
		baseValue: number;
		/** base value modified by `increasedBy` */
		totalValue: number;
		/** set in items like tear or gluttonous greaves which passives' modify the displayed number */
		increasedBy?: number;
	}[];
	variables: ReturnType<typeof replaceGameVariables>['variables'];
	unknownVariables: ReturnType<typeof replaceGameVariables>['unknownVariables'];
	tooltipShopAnyExtendedVInfo: boolean;
	tooltipInventoryAnyExtendedVInfo: boolean;
	footerLeftAnyExtendedVInfo?: boolean;
	/** same as `tooltipShop` but with `replaceGameVariables`' `replaceOptions.isExtended: true` */
	tooltipShopExtended?: ITextData['items'][keyof ITextData['items']]['tooltipShop'];
	/** same as `tooltipInventory` but with `replaceGameVariables`' `replaceOptions.isExtended: true` */
	tooltipInventoryExtended?: ITextData['items'][keyof ITextData['items']]['tooltipInventory'];
	/** same as `footerLeft` but with `replaceGameVariables`' `replaceOptions.isExtended: true` */
	footerLeftExtended?: ITextData['items'][keyof ITextData['items']]['footerLeft'];
	isMasterwork?: boolean;
}

export interface IComputedDragonAbilityDescription {
	dragon: IDragonName;
	type: 'stack' | 'soul';
	title: string;
	text: string;
	textExtended?: string;
	invalidMessage?: string;
	anyUnknownVariables?: number;
	variables: ReturnType<typeof replaceGameVariables>['variables'];
	unknownVariables: ReturnType<typeof replaceGameVariables>['unknownVariables'];
	/** see original type's docs */
	anyExtendedVariables: IReplaceGameVariablesRV['anyExtendedVariables'];
}

export interface IComputedAppliedEffect {
	abilityId: IEffectAbilityId;
	imgData: IGameImageData;
	imgText?: ComputedRef<ReturnType<NonNullable<IEffectSpecific['imgText']>> | undefined>;
	isActive: ComputedRef<number | undefined>;
	specific: IEffectSpecific;
	/** the `maxValue` computed from the effect specific */
	maxValue?: number;
	/** output of `IEffectSpecific.variables?.calculate()` */
	resultVariables?: ComputedRef<IReplaceGameVariablesRV['variables']>;
	source: IDamageSourceEffect['source'];
}

interface IDamageSourceComputed {
	formattedStatTotals: ComputedRef<Record<IChampionStatName, number>>;
	items: ComputedRef<(IComputedItemDescription | undefined)[]>;
	itemImage: ComputedRef<
		(
			| {
					text?: string | number;
					textLabel?: string;
					isActive?: ReturnType<NonNullable<IRuntimeItemSpecific['imgActive']>>;
			  }
			| undefined
		)[]
	>;
	masterworkItemSlotIndex: ComputedRef<number>;
	abilities: ComputedRef<Record<IChampionAbilityKey, IComputedAbilityDescription[]>>;
	dragonSoulAbility: ComputedRef<IComputedDragonAbilityDescription | undefined>;
	effects: ShallowRef<IComputedAppliedEffect[]>;
	variables: ComputedRef<{
		items: Record<string, IDynamicVariables | undefined>;
		runes: {
			shards: Record<IRuneShardSlotName, IDynamicVariables | undefined>;
		};
		abilities: Record<IChampionAbilityKey, (IDynamicVariables | undefined)[]>;
		dragonSoulAbility: IDynamicVariables | undefined;
	}>;
}

export interface ICalculateStatsHookArgs {
	isRanged: IStatsCalculationResult['isRanged'];
	adaptiveForceMeta: IAdaptiveForceStatRv;
	baseStats: IStatsCalculationResult['base'];
	levelStats: IStatsCalculationResult['level'];
	baseOnLevelStats: IStatsCalculationResult['baseOnLevel'];
	runeShardStats: IStatsCalculationResult['runeShards'];
	dragonStats: IStatsCalculationResult['dragon'];
	dragonStatMultipliers: IStatsCalculationResult['dragonStatMultipliers'];
	itemBaseStats: IStatsCalculationResult['itemBase'];
	itemPassivesStats: IStatsCalculationResult['itemPassive'];
	itemTotalStats: IStatsCalculationResult['itemTotal'];
	itemStatIncreases: IStatsCalculationResult['itemStatIncreases'];
	championPassiveStats: IStatsCalculationResult['championPassive'];
	effectStats: IStatsCalculationResult['effect'];
	bonusStats: IStatsCalculationResult['bonus'];
	totalPreMultipliersStats: IStatsCalculationResult['totalPreMultipliers'];
	totalMultipliersStats: IStatsCalculationResult['totalMultipliers'];
	totalStats: IStatsCalculationResult['total'];
}

type ICalculateStatsPhaseHook<Id extends IChampionId | undefined, K extends keyof ICalculateStatsHookArgs> = ICalculateChampionStatsHook<(self: DamageSource<Id>, args: Pick<ICalculateStatsHookArgs, K>) => void>;

/**
 * any hooks that will be called at various points in calculations, if provided
 */
export interface ICalculateChampionStatsHookSource<Id extends IChampionId | undefined = undefined> {
	/** runs after resolving the champion in `calculateChampionStats` */
	postInit?: ICalculateStatsPhaseHook<Id, 'baseStats' | 'levelStats' | 'bonusStats' | 'effectStats' | 'championPassiveStats'>;
	/** anything added to `itemPassivesStats` will be added to `itemTotalStats` */
	preItemTotal?: ICalculateStatsPhaseHook<Id, 'isRanged' | 'championPassiveStats' | 'itemBaseStats' | 'itemPassivesStats' | 'baseStats' | 'baseOnLevelStats' | 'itemStatIncreases' | 'effectStats' | 'dragonStats' | 'dragonStatMultipliers'>;
	/** after item total stats have been summed up, before rune shard stats */
	postItemTotal?: ICalculateStatsPhaseHook<Id, 'itemPassivesStats' | 'itemTotalStats' | 'championPassiveStats' | 'totalMultipliersStats'>;
	/** runs after creating empty `runeShardStats`, before adding them up to `levelAndRunesStats` */
	onRuneShards?: ICalculateStatsPhaseHook<Id, 'isRanged' | 'baseStats' | 'runeShardStats' | 'adaptiveForceMeta'>;
	/** runs after rune shards */
	onChampionPassive?: ICalculateStatsPhaseHook<Id, 'isRanged' | 'baseStats' | 'championPassiveStats'>;
	/** runs before totalling all stats to total bonus */
	preBonus?: ICalculateStatsPhaseHook<Id, 'isRanged' | 'runeShardStats' | 'championPassiveStats' | 'itemBaseStats' | 'itemPassivesStats' | 'itemTotalStats' | 'baseOnLevelStats' | 'bonusStats'>;
	/** runs after bonus stats have been summed up, before move speed calc */
	postBonus?: ICalculateStatsPhaseHook<Id, 'bonusStats' | 'championPassiveStats' | 'totalPreMultipliersStats' | 'baseOnLevelStats'>;
	/**
	 * runs when total stats have been calculated but before any total multipliers like mid quest or dragons
	 * anything added to `totalMultipliersStats` will be added into `bonusStats` and `totalStats`
	 */
	onTotalPreMultipliers?: ICalculateStatsPhaseHook<
		Id,
		| 'isRanged'
		| 'totalPreMultipliersStats'
		| 'totalMultipliersStats'
		| 'runeShardStats'
		| 'bonusStats'
		| 'baseOnLevelStats'
		| 'baseStats'
		| 'effectStats'
		| 'itemPassivesStats'
		| 'itemTotalStats'
		| 'championPassiveStats'
		| 'adaptiveForceMeta'
	>;
	preShred?: ICalculateStatsPhaseHook<
		Id,
		'totalStats' | 'totalPreMultipliersStats' | 'totalMultipliersStats' | 'dragonStats' | 'dragonStatMultipliers' | 'bonusStats' | 'itemPassivesStats' | 'itemTotalStats' | 'baseOnLevelStats' | 'championPassiveStats'
	>;
	postTotal?: ICalculateStatsPhaseHook<
		Id,
		| 'isRanged'
		| 'adaptiveForceMeta'
		| 'totalStats'
		| 'runeShardStats'
		| 'totalPreMultipliersStats'
		| 'totalMultipliersStats'
		| 'dragonStats'
		| 'dragonStatMultipliers'
		| 'bonusStats'
		| 'effectStats'
		| 'itemPassivesStats'
		| 'itemTotalStats'
		| 'baseOnLevelStats'
		| 'championPassiveStats'
	>;
	/** currently last, healing mults happen after `postTotal` hooks. As of 26.21 only Sion uses it */
	postHealMults?: ICalculateStatsPhaseHook<Id, 'totalStats' | 'bonusStats' | 'baseOnLevelStats' | 'totalMultipliersStats'>;
}

type ICalculateStatsGroupedHooks = {
	[K in keyof ICalculateChampionStatsHookSource]?: NonNullable<ICalculateChampionStatsHookSource[K]>[];
};

interface ICalculateChampionStatsHook<T extends (self: DamageSource, args: any) => void> {
	handler: (
		self: Parameters<T>[0],
		stats: Parameters<T>[1],
		meta: {
			/** see the type definition for info */
			variables: IStatsCalculationVariables;
			/** see the type definition for info */
			pipeline: IStatsCalculationPipeline;
			/** loosely typed inspection-only debug values */
			debug: Record<string, number>;
			/** see the type definition for info */
			debuffs: IStatsCalculationDebuffs;
			/** see the type definition for info */
			effectVars: IStatsCalculationEffectVars;
		},
	) => void;
	/** the higher, the **later** it will run */
	priority?: number;
}

export interface IEffectOntoTargetVarsHook<Id extends IChampionId | undefined = any> {
	(self: DamageSource<Id>, vars: IEffectOntoTargetVars): void;
}

export interface IDamageIOVarsHook<Id extends IChampionId | undefined = any> {
	(self: DamageSource<Id>, vars: IDamageIOVars, damageTarget?: DamageSource): void;
}

export interface IBasicAttackOnHitEntry {
	type: typeof VariableType.physical | typeof VariableType.magic | typeof VariableType.true;
	value: number;
	modifyMeta?: IVariableModifyMeta;
	source?: DamageSource;
	/** for periodic on-hit procs (e.g. Kraken Slayer every 3rd attack); modified damage is calculated on the full proc hit first, then divided by this count and added to `dps` */
	everyNAttacks?: number;
	/** when true, this on-hit effect only applies to the primary attack target and not Runaan's Hurricane bolts (e.g. Lulu Pix, Kraken Slayer) */
	primaryTargetOnly?: boolean;
	/** when true, this entry is an on-attack effect rather than a true on-hit effect and does not trigger on Guinsoo's Rageblade Phantom Hit (e.g. Lulu Pix) */
	noPhantomHit?: boolean;
	/** when true, critical strike damage reduction (Randuin's Omen) also reduces this on-hit damage when the triggering basic attack critically strikes (e.g. Guinsoo's Wrath, Muramana, Senna passive `20% AD`) */
	affectedByCritDamageReduction?: boolean;
}

type IBasicAttackHit = Pick<IBasicAttackVars['raw'], 'physical' | 'magic' | 'true'>;

export interface IBasicAttackVarsHook<Id extends IChampionId | undefined = any> {
	(
		self: DamageSource<Id>,
		vars: {
			attack: IBasicAttackHit;
			/** optional sequence of attack hits to evaluate independently and average (e.g. Yone alternating 1st physical blade and 2nd mixed blade) */
			attacks?: IBasicAttackHit[];
			onHit: IBasicAttackOnHitEntry[];
			/** when set, every Nth basic attack triggers a Guinsoo's Rageblade Phantom Hit, repeating qualifying on-hit effects and advancing periodic on-hit counters */
			phantomHitEveryNAttacks?: number;
			/** when set, non-crit basic attacks are forced to crit for `critDamageMultiplier * normalForcedCritMultiplier` (e.g. Fiendhunter Bolts `0.80`) */
			normalForcedCritMultiplier?: number;
			/** optional forced-crit multiplier override for non-crit Phantom Hit attacks when an item behaves differently on Phantom Hit (e.g. Fiendhunter Bolts `1.0` vs `0.80`) */
			phantomHitNormalForcedCritMultiplier?: number;
			/** bonus direct true damage added on natural critical strikes (e.g. Fiendhunter Bolts `15%` of normal crit damage), evaluated through the standard true-damage pipeline */
			critBonusTrueDamage: { value: number; modifyMeta?: IVariableModifyMeta; skippedOnPhantomHit?: boolean }[];
		},
		damageTarget?: DamageSource,
	): void;
}

type IDamageSourceModifyVariableFunctions = Partial<Record<VariableType, IModifyVariableFunction[]>>;

function maxAbilityVariantIndex(champion: IChampion | undefined, abilityKey: IChampionAbilityKey): number {
	/* Aphelios' `W` index is used for the offhand weapon tooltip which itself is based on his `E` ability */
	const sourceKey = champion?.id === 'Aphelios' && abilityKey === 'w' ? 'e' : abilityKey;
	return (champion?.abilities[sourceKey]?.variants.length ?? 1) - 1;
}

function cleanupUnusedInternalProperties(data: Record<string, any>, removedProperties: string[] | undefined, usedProperties: string[]): void {
	if (!removedProperties?.length) {
		return;
	}
	for (const key of removedProperties) {
		if (!usedProperties.includes(key)) {
			data[key] = undefined;
		}
	}
}

function parseKeyValueData(rawData: string | undefined, target: Record<string, number>): void {
	if (!rawData?.length) {
		return;
	}
	for (const keyValue of rawData.split('*')) {
		const [key, rawValue] = keyValue.split('-');
		if (key && rawValue) {
			const value = Number.parseFloat(rawValue);
			if (!Number.isNaN(value)) {
				target[key] = value;
			}
		}
	}
}

function parseNonNegativeFloat(rawValue: string | undefined): number | undefined {
	if (!rawValue) {
		return undefined;
	}
	const parsedValue = Number.parseFloat(rawValue);
	return Number.isNaN(parsedValue) ? undefined : Math.max(0, parsedValue);
}

function parseAbilityIndices<K extends string>(raw: string | undefined, keys: readonly K[], target: Record<K, number>): void {
	if (!raw?.length) {
		return;
	}
	for (let i = 0; i < keys.length; i++) {
		const char = raw[i];
		if (char) {
			const parsed = Number.parseInt(char);
			if (!Number.isNaN(parsed)) {
				target[keys[i]!] = Math.max(0, parsed);
			}
		}
	}
}

function formatPercentageValues(values: (string | number)[]): string[] {
	return values.map((value) => `${typeof value === 'number' ? roundNumber(value) : value}%`);
}

function applyModifyVariableFns(value: number, fns: IModifyVariableFunction[], meta: IVariableModifyMeta): number {
	return fns.reduce((acc, modify) => modify(acc, meta), value);
}

function createLazyStaticRef<T>(factory: () => T): ComputedRef<T> {
	let initialized = false;
	let value: T;
	return {
		__v_isRef: true,
		get value() {
			if (!initialized) {
				value = factory();
				initialized = true;
			}
			return value;
		},
	} as unknown as ComputedRef<T>;
}

function assignEffectChampion(target: IDamageSourceEffect<any>, specific: IEffectSpecific<any>, isResultsCopy: boolean, champion?: UnwrapRef<IDamageSourceEffect['champion']>): void {
	if (specific.sourceAbility.type !== AbilityType.champion || isResultsCopy) {
		if (champion && 'then' in champion) {
			champion.then((resolvedChampion) => (target.champion.value = resolvedChampion));
		} else if (champion !== undefined) {
			target.champion.value = champion;
		}
		return;
	}

	const championId = specific.sourceAbility.id;
	const resolvedChampion = champion && !('then' in champion) ? champion : getLoadedChampion(championId);
	if (resolvedChampion && hasLoadedChampionSpecific(championId)) {
		target.champion.value = resolvedChampion;
		return;
	}

	const championPromise = champion && 'then' in champion ? champion : (resolvedChampion ?? useChampion(championId));
	const specificPromise = hasLoadedChampionSpecific(championId) ? getLoadedChampionSpecific(championId) : useChampionSpecific(championId);
	target.champion.value = Promise.all([championPromise, specificPromise]).then(([loadedChampion]) => (target.champion.value = loadedChampion));
}

/** used to avoid initiating things unnecessarily, like ability descriptions when only their variables will be used in tests */
function createLazyGetter<T>(damageSource: DamageSource | undefined, fn: () => T): () => T {
	if (damageSource) {
		let c: ComputedRef<T> | undefined;
		return () => (c ??= damageSource._createComputed(fn)).value;
	}
	let hasValue = false;
	let value: T;
	return () => {
		if (!hasValue) {
			value = fn();
			hasValue = true;
		}
		return value;
	};
}

/** lightweight non-reactive `{ value }` holder with `__v_isRef` so `isRef`/`unref`/`toValue` work without Vue proxy or tracking overhead. Used when `isResultsCopy` is `true` (e.g. results table clones and tooltip `overrideDamageSource`s). Writing `.value` bumps `_owner._rev` to invalidate `NonReactiveComputed` caches, but does not notify Vue watchers/templates and does not track nested in-place mutations */
class NonReactiveRef<T> {
	readonly __v_isRef = true;
	private _owner: DamageSource<any>;
	private _value: T;

	constructor(owner: DamageSource<any>, value: T) {
		this._owner = owner;
		this._value = value;
	}

	get value(): T {
		return this._value;
	}

	set value(next: T) {
		this._value = next;
		this._owner._rev++;
	}
}

/** same purpose as `NonReactiveRef`, check its jsdoc */
class NonReactiveComputed<T> {
	readonly __v_isRef = true;
	private _owner: DamageSource<any>;
	private _getter: () => T;
	private _value!: T;
	private _rev = -1;
	private _targetRev = -1;

	constructor(owner: DamageSource<any>, getter: () => T) {
		this._owner = owner;
		this._getter = getter;
	}

	get value(): T {
		const rev = this._owner._rev;
		const targetRev = this._owner.calculationDamageTarget.value?._rev ?? 0;
		if (this._rev !== rev || this._targetRev !== targetRev) {
			this._value = this._getter();
			this._rev = rev;
			this._targetRev = targetRev;
		}
		return this._value;
	}
}
