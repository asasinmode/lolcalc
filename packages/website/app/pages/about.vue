<script setup lang="ts">
import { GameAbilityId } from '@lolcalc/core/GameAbilityId';
import { linkedFormattedChampionImage, simpleFormattingGameAbilityImage } from '@lolcalc/core/misc';
import { IMPLEMENTED_CHAMPION_IDS } from '@lolcalc/core/specifics/championLoader';
import { STAT_ICON, CHAMPIONS, CHAMPION_IMAGES } from '@lolcalc/data/index';
import { AbilityType, ITEM_NAME_TO_ID } from '@lolcalc/shared/index';
import { APP_VERSION } from '~/utils/version';
import '~/assets/text-page.css';

useHashTargetHighlighting();
const { championImageSize, championImage } = CHAMPION_IMAGES;
const { reportAnIssue } = useDialogs();

const formattedImg = {
	lulus: linkedFormattedChampionImage('Lulu', "Lulu's"),
	iverns: linkedFormattedChampionImage('Ivern', "Ivern's"),
	ivernW: simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.champion, 'Ivern', 'w', 0)),
};

const discrepancy = {
	maxHealthMana: useSimpleDescription(
		'about-discrepancy-max-health-mana',
		`Max <scalehealth>%i:${STAT_ICON.hp}%health</scalehealth> and <scalemana>%i:${STAT_ICON.mana}%mana</scalemana>/<scaleenergy>ability resource</scaleenergy> have a <span class="error-margin">margin of error of <strong>1</strong></span>. Most of the differences should be coming from floating point arithmetic and the in game ui rounding the displayed <scalehealth>hp</scalehealth> up and <scalemana>mana</scalemana> down. This means that the game displays something like <span class="code-like">2773.0000001</span> as <span class="code-like">2774</span>, even though it's effectively <span class="code-like">2773</span>.`,
	),
	attackRangeRfc: useSimpleDescription(
		'about-discrepancy-attack-range-rfc',
		`%i:${STAT_ICON.attackRange}%Attack range with [${simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.rfc))}Rapid Firecannon's](https://wiki.leagueoflegends.com/en-us/Rapid_Firecannon) passive active has a <span class="error-margin">margin of error of <strong>1</strong></span>. I don't know why.`,
	),
	bloodmailRetribution: useSimpleDescription(
		'about-discrepancy-bloodmail-retribution',
		`<scalead>%i:${STAT_ICON.attackDamage}%Attack damage</scalead> with [${simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.item, ITEM_NAME_TO_ID.overlordsBloodmail))}Overlord's Bloodmail's](https://wiki.leagueoflegends.com/en-us/Overlord's_Bloodmail) [Retribution](https://wiki.leagueoflegends.com/en-us/Named_item_effect#Retribution) passive can be slightly off for high <scalehealth>max hp</scalehealth> values, or might be difficult to exactly verify with the game, since it calculates it &quot;on top&quot; of other stat calculations (as if it was an external effect). For example, if in game you see a champion with <scalehealth>300 %i:${STAT_ICON.hp}%hp</scalehealth>, in that exact moment you are looking at their stats, their displayed <scalead>ad</scalead> might be lagging behind and showing the value for <scalehealth>299 %i:${STAT_ICON.hp}%hp</scalehealth> that was just there, before it regenerated. Because of this, when [Retribution](https://wiki.leagueoflegends.com/en-us/Named_item_effect#Retribution) is a factor, <scalead>%i:${STAT_ICON.attackDamage}%attack damage's</scalead> <span class="error-margin">margin of error is <strong>1</strong> within <strong>+/-0.5%</strong></span> <scalehealth>%i:${STAT_ICON.hp}%current health</scalehealth> (check if <scalead>ad</scalead> is correct within +/-0.5% <scalehealth>hp</scalehealth>).`,
	),
	damageMults: useSimpleDescription(
		'about-discrepancy-damage-mults',
		`Ally on-hit damage buffs like ${formattedImg.iverns} ${formattedImg.ivernW}<b>Brushmaker</b> or ${formattedImg.lulus} ${simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.champion, 'Lulu', 'passive', 0))}<b>Pix, Faerie Companion</b> normally use the <strong>buff caster's</strong> [damage modifiers](https://wiki.leagueoflegends.com/en-us/Damage_modifier) and [penetration](https://wiki.leagueoflegends.com/en-us/Penetration) (never both champions' at once). However, <span class="error-margin">on a killing blow the game switches to the attacking ally's modifiers and penetration</span> to credit them the kill. <strong>lolcalc always calculates using the caster's stats</strong> (as on normal non-killing hits). <rules>In practice tool a target dummy at 0 <scalehealth>HP</scalehealth> counts every hit as a killing blow. It will use the attacking ally's modifiers and penetration instead of the caster's.</rules>`,
	),
	testingHealValues: useSimpleDescription(
		'about-discrepancy-testing-heal-values',
		`Not necessarily a discrepancy, but when testing any <healing>healing</healing> values in game, if a <scalehealth>HP regen</scalehealth> tick happens at the same time a <healing>heal</healing> is received, <span class="error-margin">it will be included in the floating <healing>heal</healing> number</span>. This means that, on the same ability, you can see different <healing>green</healing> floating numbers, despite no stats or effects changing. <strong>Always test things <u>at least</u> twice and record it</strong>. <rules>If I can't reproduce something, I can't fix it.</rules>`,
	),
};

const nonPassiveAbilitiesDisclaimer = useSimpleDescription(
	'about-non-passive-abilities-disclaimer',
	`Non-passive abilities of most champions (like [${simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.champion, 'Ambessa', 'r', 0))}Ambessa R passive](https://wiki.leagueoflegends.com/en-us/Ambessa#Public_Execution) or [${simpleFormattingGameAbilityImage(GameAbilityId.build(AbilityType.champion, 'Nocturne', 'w', 0))}Nocturne W passive](https://wiki.leagueoflegends.com/en-us/Nocturne#Shroud_of_Darkness)) and [rune paths](https://wiki.leagueoflegends.com/en-us/Rune#Rune_paths) <span class="error-margin">are not implemented</span> <i>(yet)</i>. <strong>If you want to verify the results yourself</strong>, make sure to choose harmless runes with no impact on calculations. I also recommend recording any test sessions you do, both so you can include them in bug reports and to make your debugging easier.`,
);
</script>

<template>
	<main id="about" class="text-page">
		<h1>about</h1>

		<p>For instructions on how to use it, check the <NuxtLink to="/guide">guide page</NuxtLink></p>

		<TextPageToc>
			<li><NuxtLink to="#what-is-it">what is it?</NuxtLink></li>
			<li><NuxtLink to="#does-it-work">does it work?</NuxtLink></li>
			<li><NuxtLink to="#known-discrepancies">known calculation discrepancies</NuxtLink></li>
			<li><NuxtLink to="#implemented-champions">fully implemented champions</NuxtLink></li>
			<li><NuxtLink to="#support">support</NuxtLink></li>
			<li><NuxtLink to="#roadmap">roadmap</NuxtLink></li>
			<li><NuxtLink to="#acknowledgements">acknowledgements</NuxtLink></li>
			<li>
				<NuxtLink to="#misc">misc</NuxtLink>
				<ul>
					<li><NuxtLink to="#league-new-dawn">League New Dawn</NuxtLink></li>
					<li><NuxtLink to="#versioning">alpha/beta/release versions</NuxtLink></li>
					<li><NuxtLink to="#ads-paywalling">ads and paywalling</NuxtLink></li>
					<li><NuxtLink to="#discord">discord</NuxtLink></li>
				</ul>
			</li>
			<li><NuxtLink to="#privacy-policy">privacy policy</NuxtLink></li>
		</TextPageToc>

		<TextPageHeading id="what-is-it" text="what is it?" />
		<p>
			<strong>lolcalc</strong> is intended to be a tool for <NuxtLink to="https://www.leagueoflegends.com/" target="_blank">League of Legends</NuxtLink> that shows the same numbers the game does. The currently aimed for numbers are items,
			runes, champion abilities and their + some other common effects/buffs/debuffs, for any combination of them.
		</p>
		<p><u>It's not a game simulation</u> and there is currently no timeline for implementing one. Something like the damage of a <span class="code-like">Q + W + aa + aa + E + R</span> combo is currently out of the scope of this project.</p>
		<p><u>The main goal is build comparison</u>. <strong>lolcalc</strong> should, fairly accurately, show the difference between the damage and stats of various champion builds, making it easier to find the best one.</p>

		<TextPageHeading id="does-it-work" text="does it work?" />
		<p>
			While it's impossible for me to check all 172+ champions with every item/rune/dragon/quest/buff/debuff combination, I tried my best to make it work. The <NuxtLink to="/guide">guide page</NuxtLink> has a few
			<NuxtLink to="/guide#example-configurations">example configurations</NuxtLink> and <NuxtLink to="/guide#tutorials">step-by-step tutorials</NuxtLink> showcasing <strong>lolcalc's</strong> capabilities. If you encounter a configuration
			that's not calculated correctly (<NuxtLink to="#known-discrepancies">known discrepancies</NuxtLink>), please <button class="link-like" @click="reportAnIssue">report it</button>.
		</p>
		<p class="alert warning">
			For now only champion <u>passives</u> (not QWER), items, and rune <u>shards</u> (not paths) calculate properly.
			<Icon class="i-ph:warning" />
		</p>
		<p class="game-description" v-html="nonPassiveAbilitiesDisclaimer" />
		<p>For when these and other features will be implemented, check <NuxtLink to="#roadmap">the roadmap</NuxtLink>.</p>

		<TextPageHeading id="known-discrepancies" text="known calculation discrepancies" />
		<ul>
			<li class="game-description" v-html="discrepancy.maxHealthMana.value" />
			<li class="game-description" v-html="discrepancy.attackRangeRfc.value" />
			<li class="game-description" v-html="discrepancy.bloodmailRetribution.value" />
			<li class="game-description" v-html="discrepancy.damageMults.value" />
			<li class="game-description" v-html="discrepancy.testingHealValues.value" />
		</ul>

		<TextPageHeading id="implemented-champions" :text="`implemented champions (${IMPLEMENTED_CHAMPION_IDS.length}/${Object.keys(CHAMPIONS).length - 1})`" />
		<p>
			These champions have been fully implemented so far. All of their abilities' passives are expected to calculate correctly and their variables in the <i>results table</i> should account for things like target resists or item passives.
		</p>
		<ul id="implemented-champion-list" v-once>
			<li v-for="championId in IMPLEMENTED_CHAMPION_IDS" :key="championId" :title="CHAMPIONS[championId].name">
				{{ CHAMPIONS[championId].name }}
				<img :src="championImage(CHAMPIONS[championId].image, championId)" alt="" :width="championImageSize(championId)" :height="championImageSize(championId)" aria-hidden="true" />
			</li>
		</ul>

		<TextPageHeading id="support" text="support" />
		<p>
			The best way to support the project is to give me money, which you can do through X, Y or Z. I'd love to be able to work on <strong>lolcalc</strong> full-time and I'm thankful for any support. I'm also open to any League/programming
			related job offers and would appreciate recommendations.
		</p>
		<p>
			The second best way is to contribute to the codebase, which you can start with by reading the <NuxtLink to="https://github.com/asasinmode/lolcalc/" target="_blank">README</NuxtLink> and
			<NuxtLink to="https://github.com/asasinmode/lolcalc?tab=contributing-ov-file" target="_blank">CONTRIBUTING</NuxtLink> files.
		</p>
		<p>If you have any questions, feel free to contact me through the platforms listed at the bottom of this page.</p>

		<TextPageHeading id="roadmap" text="roadmap" />
		<p>
			Below is the list of <i>a few</i> things that are currently being worked on/will be worked on the soonest. For full list of planned features and ideas, see the
			<NuxtLink to="https://github.com/asasinmode/lolcalc/blob/main/ROADMAP.md" target="_blank">ROADMAP</NuxtLink> on the project's github page
		</p>
		<ul>
			<li>
				rest of basic attack affecting effects and abilities <i>(this ends alpha - <strong>lolcalc</strong> enters beta)</i>
			</li>
			<li>all champion abilities - their passives, effects, calculating their cooldowns, cleaning up their results <i>(also the target for version 1.0, end of beta)</i></li>
			<li>keyboard navigation improvements</li>
			<li>better screen reader experience</li>
		</ul>

		<TextPageHeading id="acknowledgements" text="acknowledgements" />
		<p>
			This project would not exist without
			<NuxtLink to="https://communitydragon.org/" target="_blank">Community Dragon</NuxtLink> and I want to thank its contributors, as well as people on their discord server that helped me during the development.
		</p>
		<p>Thanks to my homies who helped me test the website and verify the results in game.</p>
		<p>Thanks to Riot Games for not chronobreaking this project (🤞) and for their policy that allowed me to make it. <i>Please add setting your and target dummy's dragon soul in practice tool</i></p>
		<p>
			All of the <u>text</u> that's not from the game itself was written by me. The <u>code</u> in this project was written - to varying degrees - using LLMs. It would've taken me a few more months to get to where it is without them. Being
			able to paste into one the stats/variables and have it guess formulas for what Riot is doing under the hood was very helpful.<br />
			Additionally, up to and including November of 2026 (11 months of work), I used only what's available for free. You are welcome to check the
			<NuxtLink to="https://github.com/asasinmode/lolcalc" target="_blank">project's github repository</NuxtLink> and the commits to judge for yourself if it's slop. I'm open to improvement suggestions.
		</p>

		<TextPageHeading id="misc" text="misc" />
		<dl>
			<dt id="league-new-dawn">league new dawn (next) <TextPageSectionLink target="league-new-dawn" text="league new dawn" /></dt>
			<dd>
				As of writing this (<time datetime="2026-12-16">16.12.2026</time>), there's a <NuxtLink to="https://youtu.be/vs3p3mNhRXo?si=7V1_qM-P3ocWsVYF" target="_blank">teaser for League of Legends: New Dawn</NuxtLink> and various info is
				being shared from PBE about the changes for the new, 2027 season. Depending on when (hopefully not if) Riot approves this app, I will either release what's already there before the new season or, if the approval comes late, I will
				update everything with the new season changes, then try to release the app that I'm guessing will be in <i>beta</i> version at that point.
			</dd>
			<dt id="versioning">alpha/beta/release versions <TextPageSectionLink target="versioning" text="versioning" /></dt>
			<dd>
				<p>
					The current <span class="code-like">alpha</span> version will end when the <strong>stats</strong> and <strong>basic attack damage</strong> of all champions and their <u>passives</u> (not QWER) are calculated properly with any
					items/rune shards/dragons/role quests and their effects combination. For more details, check <NuxtLink to="#roadmap">the roadmap</NuxtLink>
				</p>
				<p>
					The <strong>lolcalc</strong> version you are using is <span class="code-like">{{ APP_VERSION }}</span
					>. The newest version number and the changelog can be found on the <NuxtLink to="https://github.com/asasinmode/lolcalc/releases" target="_blank">github releases page</NuxtLink>
				</p>
			</dd>
			<dt id="ads-paywalling">ads and paywalling <TextPageSectionLink target="ads-paywalling" text="ads and paywalling" /></dt>
			<dd>
				I will try my best to keep the calculator and all of its features free (+ it's
				<NuxtLink to="https://github.com/asasinmode/lolcalc" target="_blank">open source</NuxtLink>). That said, hosting costs money and maintaining it takes a lot of my time and effort. Please consider
				<NuxtLink to="#support">supporting the project</NuxtLink>
			</dd>
			<dt id="discord">discord? telegram? whatsapp group chat? <TextPageSectionLink target="discord" text="discord" /></dt>
			<dd>
				<p>At the moment I can't commit to managing and moderating a discord server. Sorry.</p>
				<p>
					Additionally, while these and other chat platforms are cool, anything discussed there doesn't show up when I google it. If you think other people might find whatever you want to discuss/need help with useful, open a
					<NuxtLink to="https://github.com/asasinmode/lolcalc/discussions" target="_blank">discussion on the project's github page</NuxtLink>.
				</p>
				<p>
					If you want to be in a community dedicated to League of Legends theorycrafting, I encourage you to share this tool and your findings in the communities you are already in - subreddits, discord servers or lobby chats in the League
					client. You can message me directly as well, contact info at the bottom of the page.
				</p>
			</dd>
		</dl>

		<TextPageHeading id="privacy-policy" text="privacy policy" />
		<p>
			<strong>lolcalc</strong> doesn't collect or store any personal data. Your configuration is stored in the browser's local storage and never leaves your device. Configurations can be shared with a link generated by the
			<b>"share"</b> button. If you report an issue, its: title, category, message, your contact information (optional, <span>will be publicly visible</span>), current configuration link (optional) and the <strong>lolcalc</strong> version
			you are using; will be sent to the <NuxtLink to="https://github.com/asasinmode/lolcalc" target="_blank">project's Github repository</NuxtLink> and are subject to
			<NuxtLink to="https://docs.github.com/en/site-policy/github-terms/github-terms-of-service" target="_blank">Github's TOS</NuxtLink>.
		</p>
	</main>
</template>

<style>
@layer page {
	#about {
		#privacy-policy + p > span {
			--at-apply: 'text-red-600';
		}
	}
}

@layer overrides {
	#implemented-champion-list {
		--at-apply: 'flex flex-wrap';

		> li {
			/* not sure why the 1 px less than min supported viewport width (320px) is necessary to make 7 items fit on it */
			--at-apply: 'block m-0 size-[calc((319px-2*var(--size-page-px))/7)] tracking-[0] text-[length:0px] leading-[0] text-transparent';

			> img {
				--at-apply: 'size-full';
			}
		}
	}
}
</style>
