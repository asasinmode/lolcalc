import type { IBasicAttackVars, IDamageIOVars, IEffectOntoTargetVars, IVariableModifyMeta } from '@lolcalc/shared';
import { AbilityType, ITEM_NAME_TO_ID, VariableType } from '@lolcalc/shared';
import type { DamageSource, IBasicAttackOnHitEntry, IBasicAttackVarsHook } from '../DamageSource';
import { GameAbilityId } from '../GameAbilityId.ts';
import type { IGameAbilityId } from '../GameAbilityId.ts';

export function calculateEffectsOntoTargetVars(self: DamageSource): IEffectOntoTargetVars {
	const rv: IEffectOntoTargetVars = {};

	for (const hook of self.effectOntoTargetVarsHooks.value) {
		hook(self, rv);
	}

	return rv;
}

export function calculateResistPercentageReduction(resists: number): number {
	return resists >= 0 ? resists / (resists + 100) : resists / (100 - resists);
}

function modifyByResists(value: number, flatPen: number, percentPen: number, resists = 0): number {
	const effectiveResists = resists < 0 ? resists : Math.max(0, resists * (1 - percentPen) - flatPen);
	return value * (1 - calculateResistPercentageReduction(effectiveResists));
}

function getSourceAdditiveAmp(additiveAmp: IDamageIOVars['dealt']['additiveAmp'], source: IVariableModifyMeta['source']): number {
	switch (source) {
		case 'ability':
		case 'passive':
			return additiveAmp.abilityAndPassive;
		case 'abilityOnHit':
			return additiveAmp.abilityOnHit;
		case 'dragon':
			return additiveAmp.dragon;
		case 'itemActive':
			return additiveAmp.itemActive;
		default:
			return 0;
	}
}

function applyFlatReductions(damage: number, entries: IDamageIOVars['taken']['basicAttackPostResistFlatReduction']): number {
	for (const entry of entries) {
		damage -= Math.min(entry.amount, damage * entry.maxPercent);
	}
	return damage;
}

interface IModifiedDamageOptions {
	/** populated with intermediate damage values: `stage2Damage` after Stage 2 (used for Corki passive) and `preResistDamage` after Stage 2 & Stage 3 (used for Amumu's Curse) */
	out?: { preResistDamage?: number; stage2Damage?: number };
	/** skip Stage 3 target damage amplifiers (`taken.ampMult`); used for Amumu's Curse true damage which already inherited them from its triggering magic hit */
	skipTargetAmps?: boolean;
}

/**
 * 6-stage damage calculation pipeline matching in-game observations (see `packages/core/docs/damage.md`).
 * used by both ability/item/dragon variables (`GLOBAL_MODIFY_VARIABLE_FNS`) and basic attacks (`sourceDamageBasicAttackVars`).
 */
export function calculateModifiedDamage(
	rawValue: number,
	damageType: typeof VariableType.physical | typeof VariableType.magic | typeof VariableType.true | typeof VariableType.adaptive,
	source: DamageSource,
	target: DamageSource | undefined,
	modifyMeta: IVariableModifyMeta = {},
	options?: IModifiedDamageOptions,
): number {
	const out = options?.out;
	if (rawValue <= 0 || !Number.isFinite(rawValue)) {
		if (out) {
			out.stage2Damage = rawValue;
			out.preResistDamage = rawValue;
		}
		return rawValue;
	}

	if (modifyMeta.ticks && modifyMeta.ticks > 1) {
		const tickOut: { preResistDamage?: number; stage2Damage?: number } | undefined = out ? {} : undefined;
		const singleTick = calculateModifiedDamage(rawValue / modifyMeta.ticks, damageType, source, target, { ...modifyMeta, ticks: 1 }, { ...options, out: tickOut });
		if (out) {
			if (tickOut?.stage2Damage !== undefined) {
				out.stage2Damage = tickOut.stage2Damage * modifyMeta.ticks;
			}
			if (tickOut?.preResistDamage !== undefined) {
				out.preResistDamage = tickOut.preResistDamage * modifyMeta.ticks;
			}
		}
		return singleTick * modifyMeta.ticks;
	}

	const resolvedType = damageType === VariableType.adaptive ? (source.stats.value.meta.adaptiveDamageType as typeof VariableType.physical | typeof VariableType.magic) : damageType;

	const dealt = (source.calculationDamageTarget.value === target ? source.damageIOVars.value : sourceDamageIOVars(source, target)).dealt;
	const taken = target?.damageIOVars.value.taken;
	const sourceAdditiveAmp = getSourceAdditiveAmp(dealt.additiveAmp, modifyMeta.source);

	if (modifyMeta.fromBasicAttackStage2) {
		const damage = rawValue * (1 + dealt.additiveAmp.all + (taken?.attackerAdditiveAmp ?? 0)) * dealt.physicalBasicAttackMult;
		if (out) {
			out.stage2Damage = damage;
			out.preResistDamage = damage;
		}
		return damage;
	}

	/* Stage 2: Attacker boosts (applies to physical, magic, and true) */
	let damage = rawValue * (1 + dealt.additiveAmp.all + (taken?.attackerAdditiveAmp ?? 0) + sourceAdditiveAmp);

	if (modifyMeta.source === 'basicAttack' && resolvedType === VariableType.physical) {
		damage *= dealt.physicalBasicAttackMult;
	}

	if ((resolvedType === VariableType.magic || resolvedType === VariableType.true) && dealt.shadowflameCrit && !(modifyMeta.source === 'basicAttack' && resolvedType === VariableType.magic)) {
		damage *= 1 + dealt.shadowflameCritBonus * (1 - (taken?.critDamageReduction ?? 0));
	}

	if (out) {
		out.stage2Damage = damage;
	}

	/* Stage 3: Pre-resist percentage multipliers (target amps apply to direct true damage too; reductions are non-true only) */
	if (resolvedType === VariableType.true) {
		if (taken && !options?.skipTargetAmps) {
			damage *= taken.ampMult.all;
		}
		if (out) {
			out.preResistDamage = damage;
		}
		return damage;
	}

	damage *= dealt.reductionMult;
	if (taken) {
		damage *= (options?.skipTargetAmps ? 1 : taken.ampMult.all * taken.ampMult[resolvedType]) * taken.reductionMult.all * taken.reductionMult[resolvedType];
	}

	if (out) {
		out.preResistDamage = damage;
	}

	/* Stage 4: Pre-resist flat reductions (Fizz passive, Amumu E passive; non-true only) */
	if (taken) {
		damage = applyFlatReductions(damage, taken.preResistFlatReduction.all);
		damage = applyFlatReductions(damage, taken.preResistFlatReduction[resolvedType]);
	}

	/* Stage 5: Resists & Plated Steelcaps (non-true only) */
	const { percentArmorPen, lethality, percentMagicPen, flatMagicPen } = source.stats.value.total;
	if (resolvedType === VariableType.physical) {
		damage = modifyByResists(damage, lethality, percentArmorPen, target?.stats.value.total.armor);
	} else {
		damage = modifyByResists(damage, flatMagicPen, percentMagicPen, target?.stats.value.total.magicResist);
	}
	if (modifyMeta.source === 'basicAttack' && taken) {
		damage *= taken.basicAttackMult;
	}

	/* Stage 6: Post-resist attack/crit/redirection reductions (non-true only) */
	if (taken) {
		if (modifyMeta.source === 'basicAttack' && resolvedType === VariableType.physical) {
			damage = applyFlatReductions(damage, taken.basicAttackPostResistFlatReduction);
		}

		if (modifyMeta.isNativeCrit && taken.critDamageReduction) {
			damage *= 1 - taken.critDamageReduction;
		}

		damage *= taken.postMitigationMult;
	}

	return damage;
}

/** everything related to source damage output and incoming damage modifiers */
export function sourceDamageIOVars(self: DamageSource, target: DamageSource | undefined = self.calculationDamageTarget.value): IDamageIOVars {
	const rv: IDamageIOVars = {
		dealt: {
			additiveAmp: {
				all: 0,
				abilityAndPassive: 0,
				abilityOnHit: 0,
				dragon: 0,
				itemActive: 0,
			},
			physicalBasicAttackMult: 1,
			shadowflameCrit: false,
			shadowflameCritBonus: 0,
			reductionMult: 1,
			attackBonusTrueDamageRatio: 0,
		},
		taken: {
			attackerAdditiveAmp: 0,
			ampMult: {
				all: 1,
				magic: 1,
				physical: 1,
			},
			reductionMult: {
				all: 1,
				magic: 1,
				physical: 1,
			},
			preResistFlatReduction: {
				all: [],
				physical: [],
				magic: [],
			},
			basicAttackMult: 1,
			basicAttackPostResistFlatReduction: [],
			critDamageReduction: 0,
			postMitigationMult: 1,
			amumuCurseTrueDamageRatio: 0,
		},
		tracking: {},
	};

	for (const hook of self.damageIOVarsHooks.value) {
		hook(self, rv, target);
	}

	return rv;
}

export interface IBasicAttackVarsOptions {
	/** Currently for tests only. When `true`, externally granted on-hit effects (e.g. Lulu Pix, Ivern W) use the attacking ally's (`self`) damage multipliers and penetration instead of the effect caster's (`entry.source`), matching in-game killing-blow credit redirection. */
	killingBlow?: boolean;
}

// item on hit
//   check tiamat items damage
// champions
//   sion passive, ashe passive, akshan passive, braum passive, graves passive, irelia passive, jinx Q, locke passive, orianna passive, rell passive, tahm kench passive, volibear passive, ekko W, elise passive
//   jhin passive
//   kayn passive assassin at the start of combat
/** everything needed for basic attacks results section */
export function sourceDamageBasicAttackVars(self: DamageSource, options?: IBasicAttackVarsOptions): IBasicAttackVars {
	const target = self.calculationDamageTarget.value;
	const { total: totalStats } = self.stats.value;

	const attack: Pick<IBasicAttackVars['raw'], 'physical' | 'magic' | 'true'> = {
		physical: totalStats.attackDamage,
		magic: 0,
		true: 0,
	};
	const onHitEntries: IBasicAttackOnHitEntry[] = [];
	const hookVars: Parameters<IBasicAttackVarsHook>[1] = { attack, onHit: onHitEntries, critBonusTrueDamage: [] };

	for (const hook of self.basicAttackHooks.value) {
		hook(self, hookVars, target);
	}

	const attackHits = hookVars.attacks?.length ? hookVars.attacks : [hookVars.attack];
	const hitCount = attackHits.length;

	let rawAttackPhysical = 0;
	let rawAttackMagic = 0;
	let rawAttackTrue = 0;
	for (const hit of attackHits) {
		rawAttackPhysical += hit.physical;
		rawAttackMagic += hit.magic;
		rawAttackTrue += hit.true;
	}
	rawAttackPhysical /= hitCount;
	rawAttackMagic /= hitCount;
	rawAttackTrue /= hitCount;

	const raw: IBasicAttackVars['raw'] = {
		physical: rawAttackPhysical,
		magic: rawAttackMagic,
		true: rawAttackTrue,
		total: 0,
		dps: 0,
	};

	const amumuCurseRatio = target?.damageIOVars.value.taken.amumuCurseTrueDamageRatio ?? 0;
	const attackBonusTrueRatio = self.damageIOVars.value.dealt.attackBonusTrueDamageRatio;
	const sharedOut: { preResistDamage?: number; stage2Damage?: number } = {};
	const sharedOutOpts: IModifiedDamageOptions = { out: sharedOut };

	function calculateAmumuCurse(preResist: number, caster: DamageSource): number {
		return amumuCurseRatio > 0 && preResist > 0 ? calculateModifiedDamage(preResist * amumuCurseRatio, VariableType.true, caster, target, { source: 'onHit' }, { skipTargetAmps: true }) : 0;
	}

	function finalizeHit(hit: Pick<IBasicAttackVars['raw'], 'physical' | 'magic' | 'true' | 'total' | 'dps'>, periodic: number): void {
		hit.total = hit.physical + hit.magic + hit.true;
		hit.dps = (hit.total + periodic) * totalStats.attackSpeed;
	}

	let selfOnHitPreResistMagic = 0;
	let externalAmumuCurseTrueDamage = 0;
	const normalForcedMult = hookVars.normalForcedCritMultiplier;
	const phantomEveryN = hookVars.phantomHitEveryNAttacks;
	let boltOnHitTotal = 0;
	let boltCritOnHitTotal = 0;
	let boltSelfOnHitPreResistMagic = 0;
	let boltExternalAmumuCurseTrueDamage = 0;
	let phantomRawTotal = 0;
	let phantomNonCritOnHitTotal = 0;
	let phantomNormalOnHitTotal = 0;
	let phantomCritOnHitTotal = 0;
	let phantomSelfOnHitPreResistMagic = 0;
	let phantomExternalAmumuCurseTrueDamage = 0;
	let periodicRawPerAttack = 0;
	let periodicOnHitPerAttack = 0;
	let periodicNormalOnHitPerAttack = 0;
	let periodicCritOnHitPerAttack = 0;
	const normalOnHit = { physical: 0, magic: 0, true: 0 };
	const critOnHit = { physical: 0, magic: 0, true: 0 };
	const onHit: IBasicAttackVars['onHit'] = {
		physical: 0,
		magic: 0,
		true: 0,
		total: 0,
		dps: 0,
		boltTotal: 0,
		boltCritTotal: 0,
		phantomHitTotal: 0,
		phantomHitCritTotal: 0,
		periodicTotal: 0,
	};

	for (const entry of onHitEntries) {
		const everyN = entry.everyNAttacks;
		const modifyMeta: IVariableModifyMeta = { source: 'onHit', ...entry.modifyMeta };
		const entrySource = options?.killingBlow ? self : (entry.source ?? self);
		let entryDamage: number;
		if (entry.type === VariableType.magic && amumuCurseRatio > 0 && !(everyN && everyN > 1)) {
			sharedOut.preResistDamage = undefined;
			entryDamage = calculateModifiedDamage(entry.value, VariableType.magic, entrySource, target, modifyMeta, sharedOutOpts);
			const preResist = sharedOut.preResistDamage ?? 0;
			if (entrySource === self) {
				selfOnHitPreResistMagic += preResist;
				if (!entry.primaryTargetOnly) {
					boltSelfOnHitPreResistMagic += preResist;
				}
				if (!entry.noPhantomHit) {
					phantomSelfOnHitPreResistMagic += preResist;
				}
			} else if (preResist > 0) {
				const externalCurse = calculateAmumuCurse(preResist, entrySource);
				externalAmumuCurseTrueDamage += externalCurse;
				if (!entry.primaryTargetOnly) {
					boltExternalAmumuCurseTrueDamage += externalCurse;
				}
				if (!entry.noPhantomHit) {
					phantomExternalAmumuCurseTrueDamage += externalCurse;
				}
			}
		} else {
			entryDamage = calculateModifiedDamage(entry.value, entry.type, entrySource, target, modifyMeta);
		}
		const critEntryDamage = entry.affectedByCritDamageReduction ? calculateModifiedDamage(entry.value, entry.type, entrySource, target, { ...modifyMeta, isNativeCrit: true }) : entryDamage;
		const normalEntryDamage = normalForcedMult !== undefined ? critEntryDamage : entryDamage;
		if (everyN && everyN > 1) {
			const phantomPeriodicMult = phantomEveryN && phantomEveryN > 0 && !entry.noPhantomHit ? 1 + 1 / phantomEveryN : 1;
			periodicRawPerAttack += (entry.value / everyN) * phantomPeriodicMult;
			periodicOnHitPerAttack += (entryDamage / everyN) * phantomPeriodicMult;
			periodicNormalOnHitPerAttack += (normalEntryDamage / everyN) * phantomPeriodicMult;
			periodicCritOnHitPerAttack += (critEntryDamage / everyN) * phantomPeriodicMult;
		} else {
			raw[entry.type] += entry.value;
			onHit[entry.type] += entryDamage;
			normalOnHit[entry.type] += normalEntryDamage;
			critOnHit[entry.type] += critEntryDamage;
			if (!entry.primaryTargetOnly) {
				boltOnHitTotal += entryDamage;
				boltCritOnHitTotal += critEntryDamage;
			}
			if (!entry.noPhantomHit) {
				phantomRawTotal += entry.value;
				phantomNonCritOnHitTotal += entryDamage;
				phantomNormalOnHitTotal += normalEntryDamage;
				phantomCritOnHitTotal += critEntryDamage;
			}
		}
	}

	if (attackBonusTrueRatio > 0) {
		raw.true += rawAttackPhysical * attackBonusTrueRatio;
	}

	const normalModifyMeta: IVariableModifyMeta = normalForcedMult !== undefined ? { source: 'basicAttack', isNativeCrit: true } : { source: 'basicAttack' };
	const critModifyMeta: IVariableModifyMeta = { source: 'basicAttack', isNativeCrit: true };
	const needStage2Out = attackBonusTrueRatio > 0;
	const needMagicOut = amumuCurseRatio > 0;
	const stage2Opts = needStage2Out ? sharedOutOpts : undefined;
	const magicOpts = needMagicOut ? sharedOutOpts : undefined;
	const evalPhantomNormalForced = phantomEveryN !== undefined && phantomEveryN > 0 && hookVars.phantomHitNormalForcedCritMultiplier !== undefined && hookVars.phantomHitNormalForcedCritMultiplier !== normalForcedMult;
	const phantomNormalForcedMult = evalPhantomNormalForced ? hookVars.phantomHitNormalForcedCritMultiplier : undefined;
	const phantomNormalModifyMeta: IVariableModifyMeta = { source: 'basicAttack', isNativeCrit: true };
	let attackNormalPhysical = 0;
	let attackCritPhysical = 0;
	let attackNormalMagic = 0;
	let attackCritMagic = 0;
	let attackTrue = 0;
	let attackNormalBonusTrue = 0;
	let attackCritBonusTrue = 0;
	let attackNormalPreResistMagic = 0;
	let attackCritPreResistMagic = 0;
	let phantomAttackNormalPhysical = 0;
	let phantomAttackNormalMagic = 0;
	let phantomAttackNormalBonusTrue = 0;
	let phantomAttackNormalPreResistMagic = 0;

	for (const hit of attackHits) {
		const normalPhysicalRaw = normalForcedMult !== undefined ? hit.physical * totalStats.critDamageMultiplier * normalForcedMult : hit.physical;
		const normalMagicRaw = normalForcedMult !== undefined ? hit.magic * totalStats.critDamageMultiplier * normalForcedMult : hit.magic;
		if (needStage2Out) {
			sharedOut.stage2Damage = undefined;
		}
		attackNormalPhysical += calculateModifiedDamage(normalPhysicalRaw, VariableType.physical, self, target, normalModifyMeta, stage2Opts);
		if (needStage2Out) {
			attackNormalBonusTrue += (sharedOut.stage2Damage ?? 0) * attackBonusTrueRatio;
			sharedOut.stage2Damage = undefined;
		}
		attackCritPhysical += calculateModifiedDamage(hit.physical * totalStats.critDamageMultiplier, VariableType.physical, self, target, critModifyMeta, stage2Opts);
		if (needStage2Out) {
			attackCritBonusTrue += (sharedOut.stage2Damage ?? 0) * attackBonusTrueRatio;
		}
		if (needMagicOut) {
			sharedOut.preResistDamage = undefined;
		}
		attackNormalMagic += calculateModifiedDamage(normalMagicRaw, VariableType.magic, self, target, normalModifyMeta, magicOpts);
		if (needMagicOut) {
			attackNormalPreResistMagic += sharedOut.preResistDamage ?? 0;
			sharedOut.preResistDamage = undefined;
		}
		attackCritMagic += calculateModifiedDamage(hit.magic * totalStats.critDamageMultiplier, VariableType.magic, self, target, critModifyMeta, magicOpts);
		if (needMagicOut) {
			attackCritPreResistMagic += sharedOut.preResistDamage ?? 0;
		}
		if (phantomNormalForcedMult !== undefined) {
			/* bug/unexpected check docs/bugs.md; Fiendhunter non-crit mult on Phantom Hit */
			const phantomPhysicalRaw = hit.physical * totalStats.critDamageMultiplier * phantomNormalForcedMult;
			const phantomMagicRaw = hit.magic * totalStats.critDamageMultiplier * phantomNormalForcedMult;
			if (needStage2Out) {
				sharedOut.stage2Damage = undefined;
			}
			phantomAttackNormalPhysical += calculateModifiedDamage(phantomPhysicalRaw, VariableType.physical, self, target, phantomNormalModifyMeta, stage2Opts);
			if (needStage2Out) {
				phantomAttackNormalBonusTrue += (sharedOut.stage2Damage ?? 0) * attackBonusTrueRatio;
			}
			if (needMagicOut) {
				sharedOut.preResistDamage = undefined;
			}
			phantomAttackNormalMagic += calculateModifiedDamage(phantomMagicRaw, VariableType.magic, self, target, phantomNormalModifyMeta, magicOpts);
			if (needMagicOut) {
				phantomAttackNormalPreResistMagic += sharedOut.preResistDamage ?? 0;
			}
		}
		attackTrue += calculateModifiedDamage(hit.true, VariableType.true, self, target, { source: 'basicAttack' });
	}

	attackNormalPhysical /= hitCount;
	attackCritPhysical /= hitCount;
	attackNormalMagic /= hitCount;
	attackCritMagic /= hitCount;
	attackTrue /= hitCount;
	attackNormalBonusTrue /= hitCount;
	attackCritBonusTrue /= hitCount;
	attackNormalPreResistMagic /= hitCount;
	attackCritPreResistMagic /= hitCount;
	phantomAttackNormalPhysical /= hitCount;
	phantomAttackNormalMagic /= hitCount;
	phantomAttackNormalBonusTrue /= hitCount;
	phantomAttackNormalPreResistMagic /= hitCount;

	let extraCritTrue = 0;
	let skippedExtraCritTrue = 0;
	for (const entry of hookVars.critBonusTrueDamage) {
		const dmg = calculateModifiedDamage(entry.value, VariableType.true, self, target, { source: 'item', ...entry.modifyMeta });
		extraCritTrue += dmg;
		/* bug/unexpected check docs/bugs.md; Fiendhunter bonus true damage skipped on Phantom Hit */
		if (entry.skippedOnPhantomHit) {
			skippedExtraCritTrue += dmg;
		}
	}

	/* should be turned into hooks like `basicAttackHooks.value.postResists` if more things need to be put in different spots of this function */
	const selfNormalPreResistMagic = attackNormalPreResistMagic + selfOnHitPreResistMagic;
	const selfCritPreResistMagic = attackCritPreResistMagic + selfOnHitPreResistMagic;
	const selfNormalAmumuCurse = calculateAmumuCurse(selfNormalPreResistMagic, self);
	const selfCritAmumuCurse = attackCritPreResistMagic === attackNormalPreResistMagic ? selfNormalAmumuCurse : calculateAmumuCurse(selfCritPreResistMagic, self);
	const normalAmumuCurse = selfNormalAmumuCurse + externalAmumuCurseTrueDamage;
	const critAmumuCurse = selfCritAmumuCurse + externalAmumuCurseTrueDamage;
	const boltSelfAmumuCurseTrueDamage = boltSelfOnHitPreResistMagic === selfNormalPreResistMagic ? selfNormalAmumuCurse : calculateAmumuCurse(boltSelfOnHitPreResistMagic, self);
	const phantomSelfAmumuCurseTrueDamage = phantomSelfOnHitPreResistMagic === selfNormalPreResistMagic ? selfNormalAmumuCurse : calculateAmumuCurse(phantomSelfOnHitPreResistMagic, self);
	const phantomAmumuCurse = phantomSelfAmumuCurseTrueDamage + phantomExternalAmumuCurseTrueDamage;
	const phantomHitNonCritTotal = phantomNonCritOnHitTotal + phantomAmumuCurse;
	const phantomHitNormalTotal = phantomNormalOnHitTotal + phantomAmumuCurse;
	const phantomHitCritTotal = phantomCritOnHitTotal + phantomAmumuCurse;
	onHit.boltTotal = boltOnHitTotal + boltSelfAmumuCurseTrueDamage + boltExternalAmumuCurseTrueDamage;
	onHit.boltCritTotal = boltCritOnHitTotal + boltSelfAmumuCurseTrueDamage + boltExternalAmumuCurseTrueDamage;
	onHit.phantomHitTotal = phantomHitNormalTotal;
	onHit.phantomHitCritTotal = phantomHitCritTotal;

	if (phantomEveryN && phantomEveryN > 0) {
		periodicRawPerAttack += phantomRawTotal / phantomEveryN;
		periodicOnHitPerAttack += phantomHitNonCritTotal / phantomEveryN;
		periodicNormalOnHitPerAttack += phantomHitNormalTotal / phantomEveryN;
		periodicCritOnHitPerAttack += phantomHitCritTotal / phantomEveryN;
	}

	finalizeHit(raw, periodicRawPerAttack);

	const normal: IBasicAttackVars['normal'] = {
		physical: attackNormalPhysical + normalOnHit.physical,
		magic: attackNormalMagic + normalOnHit.magic,
		true: attackTrue + attackNormalBonusTrue + normalOnHit.true + normalAmumuCurse,
		total: 0,
		dps: 0,
	};

	const crit: IBasicAttackVars['crit'] = {
		physical: attackCritPhysical + critOnHit.physical,
		magic: attackCritMagic + critOnHit.magic,
		true: attackTrue + attackCritBonusTrue + extraCritTrue + critOnHit.true + critAmumuCurse,
		total: 0,
		dps: 0,
	};

	const average: IBasicAttackVars['average'] = {
		physical: normal.physical * (1 - totalStats.critChance) + crit.physical * totalStats.critChance,
		magic: normal.magic * (1 - totalStats.critChance) + crit.magic * totalStats.critChance,
		true: normal.true * (1 - totalStats.critChance) + crit.true * totalStats.critChance,
		total: 0,
		dps: 0,
	};

	let normalDpsExtra = periodicNormalOnHitPerAttack;
	if (phantomEveryN && phantomEveryN > 0 && phantomNormalForcedMult !== undefined) {
		const phantomCurseDelta = calculateAmumuCurse(phantomAttackNormalPreResistMagic + selfOnHitPreResistMagic, self) - selfNormalAmumuCurse;
		const phantomNormalAttackDelta = phantomAttackNormalPhysical - attackNormalPhysical + (phantomAttackNormalMagic - attackNormalMagic) + (phantomAttackNormalBonusTrue - attackNormalBonusTrue) + phantomCurseDelta;
		normalDpsExtra += phantomNormalAttackDelta / phantomEveryN;
	}
	const critDpsExtra = periodicCritOnHitPerAttack - (phantomEveryN && phantomEveryN > 0 ? skippedExtraCritTrue / phantomEveryN : 0);
	const averageDpsExtra = normalDpsExtra * (1 - totalStats.critChance) + critDpsExtra * totalStats.critChance;
	finalizeHit(normal, normalDpsExtra);
	finalizeHit(crit, critDpsExtra);
	finalizeHit(average, averageDpsExtra);
	onHit.periodicTotal = periodicOnHitPerAttack;
	finalizeHit(onHit, periodicOnHitPerAttack);

	return { raw, normal, crit, average, onHit };
}

export const IMPLEMENTED_BASIC_ATTACK_THINGS: IGameAbilityId[] = [
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.witsEnd),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.nashorsTooth),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.muramana),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.botrk),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.krakenSlayer),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.terminus),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.ardentCenser),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.recurveBow),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.guinsoo),
	GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.fiendhunterBolts),
	GameAbilityId.build(AbilityType.champion, 'Ivern', 'w', 0),
	GameAbilityId.build(AbilityType.champion, 'Lulu', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Amumu', 'e', 0),
	GameAbilityId.build(AbilityType.champion, 'Corki', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Fizz', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Kassadin', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Senna', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Warwick', 'passive', 0),
	GameAbilityId.build(AbilityType.champion, 'Yone', 'passive', 0),
];
