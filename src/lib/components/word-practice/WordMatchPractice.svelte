<script lang="ts">
	import { untrack } from 'svelte';
	import { Check, RotateCcw } from '@lucide/svelte';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import { buildDailyWordQueue, buildWordQueue, todayDay, type SM2Mark } from '$lib/deck/sm2';
	import { answerOf, buildMatchRounds, promptOf, shuffleArr } from '$lib/deck/practice-modes';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';

	interface Props {
		questions: QuizQuestion[];
		progress?: Record<string, Partial<SM2Mark> | undefined>;
		swapped?: boolean;
		recentPackIds?: string[];
		cardToPack?: Record<string, string>;
		packOrder?: string[];
		includeAll?: boolean;
		embedded?: boolean;
		onMark?: (id: string, known: boolean) => void;
		onDone?: (score: number, total: number) => void;
	}

	let {
		questions,
		progress = {},
		swapped = false,
		recentPackIds = [],
		cardToPack = {},
		packOrder = [],
		includeAll = false,
		embedded = false,
		onMark,
		onDone
	}: Props = $props();

	let rounds = $state<QuizQuestion[][]>([]);
	let roundIdx = $state(0);
	let leftItems = $state<QuizQuestion[]>([]);
	let rightItems = $state<QuizQuestion[]>([]);
	let selectedLeft = $state<string | null>(null);
	let selectedRight = $state<string | null>(null);
	let matchedIds = $state(new Set<string>());
	let missedIds = $state(new Set<string>());
	let wrongPair = $state<{ left: string; right: string } | null>(null);
	let totalCount = $state(0);
	let ready = $state(false);
	let notified = $state(false);
	let mismatchTimer: ReturnType<typeof setTimeout> | undefined;
	let advanceTimer: ReturnType<typeof setTimeout> | undefined;

	let questionIds = $derived(questions.map((q) => q.id).join('\n'));
	let finished = $derived(ready && rounds.length > 0 && roundIdx >= rounds.length);
	let completedPairs = $derived(
		rounds.slice(0, roundIdx).reduce((sum, r) => sum + r.length, 0) + matchedIds.size
	);
	let pct = $derived(totalCount > 0 ? Math.round((completedPairs / totalCount) * 100) : 0);
	let cleanCount = $derived(Math.max(0, totalCount - missedIds.size));

	function loadRound(index: number) {
		const round = rounds[index];
		if (!round) return;
		leftItems = shuffleArr(round);
		rightItems = shuffleArr(round);
		selectedLeft = null;
		selectedRight = null;
		matchedIds = new Set();
		wrongPair = null;
	}

	function deal(mode: 'all' | 'missed' = 'all') {
		clearTimeout(mismatchTimer);
		clearTimeout(advanceTimer);
		const pool = mode === 'missed' ? questions.filter((q) => missedIds.has(q.id)) : questions;
		const opts = { today: todayDay(), recentPackIds, cardToPack, packOrder };
		const scheduled = mode === 'missed' || includeAll
			? buildWordQueue(pool, progress, { ...opts, includeFuture: true })
			: buildDailyWordQueue(pool, progress, opts);
		const items = scheduled.map((e) => e.item);
		rounds = buildMatchRounds(items, 5);
		totalCount = items.length;
		roundIdx = 0;
		missedIds = new Set();
		notified = false;
		ready = true;
		loadRound(0);
	}

	function tryMatch(leftId: string, rightId: string) {
		if (leftId === rightId) {
			const next = new Set(matchedIds);
			next.add(leftId);
			matchedIds = next;
			selectedLeft = null;
			selectedRight = null;
			onMark?.(leftId, !missedIds.has(leftId));
			if (next.size >= (rounds[roundIdx]?.length ?? 0)) {
				advanceTimer = setTimeout(() => {
					roundIdx += 1;
					if (roundIdx < rounds.length) loadRound(roundIdx);
				}, 450);
			}
		} else {
			wrongPair = { left: leftId, right: rightId };
			const nextMissed = new Set(missedIds);
			nextMissed.add(leftId);
			nextMissed.add(rightId);
			missedIds = nextMissed;
			clearTimeout(mismatchTimer);
			mismatchTimer = setTimeout(() => {
				wrongPair = null;
				selectedLeft = null;
				selectedRight = null;
			}, 450);
		}
	}

	function pickLeft(id: string) {
		if (matchedIds.has(id) || wrongPair) return;
		selectedLeft = selectedLeft === id ? null : id;
		if (selectedLeft && selectedRight) tryMatch(selectedLeft, selectedRight);
	}

	function pickRight(id: string) {
		if (matchedIds.has(id) || wrongPair) return;
		selectedRight = selectedRight === id ? null : id;
		if (selectedLeft && selectedRight) tryMatch(selectedLeft, selectedRight);
	}

	$effect(() => {
		void questionIds;
		void swapped;
		untrack(() => deal('all'));
	});

	$effect(() => () => {
		clearTimeout(mismatchTimer);
		clearTimeout(advanceTimer);
	});

	$effect(() => {
		if (finished && !notified && totalCount > 0) {
			notified = true;
			onDone?.(cleanCount, totalCount);
		}
	});
</script>

{#if ready && totalCount < 2}
	<EmptyState title="Legalább 2 kártya kell" description="A párosítós módhoz adj hozzá legalább két elemet a csomaghoz." />
{:else if finished}
	<div class="mx-auto w-full max-w-[550px] py-6">
		<div class="rounded-[20px] bg-stone-100 p-6 text-center sm:p-8 dark:bg-white/5">
			<div class="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
				<Check size={26} aria-hidden="true" />
			</div>
			<h2 class="font-display text-[24px] font-extrabold text-ink-900 dark:text-white">Kör teljesítve</h2>
			<p class="mt-2 text-sm font-medium text-stone-500 dark:text-stone-400">
				{totalCount} párból {cleanCount} ment elsőre.{#if missedIds.size > 0} {missedIds.size} még gyakorlást igényel.{/if}
			</p>
			<div class="mt-4 flex flex-wrap justify-center gap-2">
				{#if missedIds.size >= 2}
					<Button variant="outline" onclick={() => deal('missed')}>
						<RotateCcw size={16} /> A nehezebbek újra ({missedIds.size})
					</Button>
				{/if}
				<Button onclick={() => deal('all')}>Új gyakorlókör</Button>
			</div>
		</div>
	</div>
{:else if rounds[roundIdx]}
	<div class={['mx-auto flex w-full max-w-[580px] flex-col', embedded ? 'min-h-[calc(100dvh-260px)]' : 'min-h-[calc(100dvh-140px)]']}>
		<div class="flex items-center gap-2">
			<div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10" role="progressbar" aria-valuenow={completedPairs} aria-valuemin={0} aria-valuemax={totalCount} aria-label="Haladás">
				<div class="h-full rounded-full bg-brand-500 transition-all duration-300 motion-reduce:transition-none" style="width: {pct}%"></div>
			</div>
			<p class="shrink-0 text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400">
				{roundIdx + 1}/{rounds.length} kör
			</p>
		</div>

		<p class="mt-3 text-center text-[13px] font-medium text-stone-500 dark:text-stone-400">
			Koppints az összetartozó párokra!
		</p>

		<div class={['mt-3 grid grid-cols-2 gap-2.5', embedded ? '' : 'pb-20']}>
			<div class="grid gap-2 content-start">
				{#each leftItems as item (item.id)}
					{@const done = matchedIds.has(item.id)}
					{@const active = selectedLeft === item.id}
					{@const bad = wrongPair?.left === item.id}
					<button
						type="button"
						disabled={done}
						onclick={() => pickLeft(item.id)}
						class={[
							'min-h-[58px] rounded-2xl border px-3 py-2.5 text-center text-[14px] font-bold break-words transition active:scale-[0.98] motion-reduce:transition-none',
							done
								? 'border-emerald-300/60 bg-emerald-50/70 text-emerald-700/70 opacity-60 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300/70'
								: bad
									? 'border-red-500 bg-red-50 text-red-900 dark:border-red-400 dark:bg-red-500/15 dark:text-red-200'
									: active
										? 'border-brand-500 bg-brand-50 text-brand-700 ring-2 ring-brand-200 dark:bg-brand-500/20 dark:text-white dark:ring-brand-500/40'
										: 'border-stone-200 bg-white text-ink-900 hover:border-brand-300 dark:border-white/10 dark:bg-stone-900 dark:text-white'
						]}
					>
						{promptOf(item, swapped)}
					</button>
				{/each}
			</div>

			<div class="grid gap-2 content-start">
				{#each rightItems as item (item.id)}
					{@const done = matchedIds.has(item.id)}
					{@const active = selectedRight === item.id}
					{@const bad = wrongPair?.right === item.id}
					<button
						type="button"
						disabled={done}
						onclick={() => pickRight(item.id)}
						class={[
							'min-h-[58px] rounded-2xl border px-3 py-2.5 text-center text-[14px] font-semibold break-words transition active:scale-[0.98] motion-reduce:transition-none',
							done
								? 'border-emerald-300/60 bg-emerald-50/70 text-emerald-700/70 opacity-60 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300/70'
								: bad
									? 'border-red-500 bg-red-50 text-red-900 dark:border-red-400 dark:bg-red-500/15 dark:text-red-200'
									: active
										? 'border-brand-500 bg-brand-50 text-brand-700 ring-2 ring-brand-200 dark:bg-brand-500/20 dark:text-white dark:ring-brand-500/40'
										: 'border-stone-200 bg-white text-ink-600 hover:border-brand-300 dark:border-white/10 dark:bg-stone-900 dark:text-stone-300'
						]}
					>
						{answerOf(item, swapped)}
					</button>
				{/each}
			</div>
		</div>
	</div>
{/if}
