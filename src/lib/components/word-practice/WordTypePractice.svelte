<script lang="ts">
	import { untrack } from 'svelte';
	import { browser } from '$app/environment';
	import { Check, CornerDownLeft, LoaderCircle, RotateCcw, Volume2, X } from '@lucide/svelte';
	import { speakWithPiper } from '$lib/pronunciation/piper-tts';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import { buildDailyWordQueue, buildWordQueue, todayDay, type SM2Mark } from '$lib/deck/sm2';
	import { answerOf, checkTypedAnswer, promptOf, type TypedCheckResult } from '$lib/deck/practice-modes';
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
		speechLang?: string;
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
		speechLang = '',
		onMark,
		onDone
	}: Props = $props();

	let queue = $state<QuizQuestion[]>([]);
	let idx = $state(0);
	let value = $state('');
	let result = $state<TypedCheckResult | null>(null);
	let outcomes = $state<Record<string, boolean>>({});
	let ready = $state(false);
	let notified = $state(false);
	let inputEl: HTMLInputElement | undefined = $state();

	let questionIds = $derived(questions.map((q) => q.id).join('\n'));
	let finished = $derived(queue.length > 0 && idx >= queue.length);
	let current = $derived(queue[Math.min(idx, queue.length - 1)] ?? null);
	let correctCount = $derived(Object.values(outcomes).filter(Boolean).length);
	let reviewed = $derived(Object.keys(outcomes).length);
	let missed = $derived(reviewed - correctCount);
	let pct = $derived(queue.length > 0 ? Math.round((Math.min(idx, queue.length) / queue.length) * 100) : 0);
	let canSpeak = $derived(browser && !!speechLang && !swapped);
	let ttsBusy = $state(false);

	function focusInput() {
		if (!browser) return;
		requestAnimationFrame(() => inputEl?.focus({ preventScroll: true }));
	}

	function deal(mode: 'all' | 'missed' = 'all') {
		const pool = mode === 'missed' ? questions.filter((q) => outcomes[q.id] === false) : questions;
		const opts = { today: todayDay(), recentPackIds, cardToPack, packOrder };
		const scheduled = mode === 'missed' || includeAll
			? buildWordQueue(pool, progress, { ...opts, includeFuture: true })
			: buildDailyWordQueue(pool, progress, opts);
		queue = scheduled.map((e) => e.item);
		idx = 0;
		value = '';
		result = null;
		outcomes = {};
		notified = false;
		ready = true;
		focusInput();
	}

	function submit(e?: Event) {
		e?.preventDefault();
		if (!current) return;
		if (result !== null) {
			nextCard();
			return;
		}
		if (!value.trim()) return;
		const expected = answerOf(current, swapped);
		const checked = checkTypedAnswer(value, expected);
		result = checked;
		outcomes = { ...outcomes, [current.id]: checked.correct };
		onMark?.(current.id, checked.correct);
	}

	function giveUp() {
		if (!current || result !== null) return;
		const expected = answerOf(current, swapped);
		result = { correct: false, exact: false, expected };
		outcomes = { ...outcomes, [current.id]: false };
		onMark?.(current.id, false);
	}

	function nextCard() {
		idx += 1;
		value = '';
		result = null;
		focusInput();
	}

	async function speakPrompt() {
		if (!canSpeak || !current || ttsBusy) return;
		const text = promptOf(current, swapped).trim();
		if (!text) return;
		ttsBusy = true;
		try {
			await speakWithPiper(text, speechLang);
		} finally {
			ttsBusy = false;
		}
	}

	$effect(() => {
		void questionIds;
		void swapped;
		untrack(() => deal('all'));
	});

	$effect(() => {
		if (finished && !notified && queue.length > 0) {
			notified = true;
			onDone?.(correctCount, reviewed);
		}
	});
</script>

{#if ready && queue.length === 0}
	<EmptyState title="Nincs gyakorolható elem" description="Ebben a csomagban még nincsenek kártyák." />
{:else if finished}
	<div class="mx-auto w-full max-w-[550px] py-6">
		<div class="rounded-[20px] bg-stone-100 p-6 text-center sm:p-8 dark:bg-white/5">
			<div class="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
				<Check size={26} aria-hidden="true" />
			</div>
			<h2 class="font-display text-[24px] font-extrabold text-ink-900 dark:text-white">Kör teljesítve</h2>
			<p class="mt-2 text-sm font-medium text-stone-500 dark:text-stone-400">
				{reviewed} válaszból {correctCount} helyes.{#if missed > 0} {missed} még gyakorlást igényel.{/if}
			</p>
			<div class="mt-4 flex flex-wrap justify-center gap-2">
				{#if missed > 0}
					<Button variant="outline" onclick={() => deal('missed')}>
						<RotateCcw size={16} /> A nehezebbek újra ({missed})
					</Button>
				{/if}
				<Button onclick={() => deal('all')}>Új gyakorlókör</Button>
			</div>
		</div>
	</div>
{:else if current}
	<div class={['mx-auto flex w-full max-w-[550px] flex-col', embedded ? 'min-h-[calc(100dvh-260px)]' : 'min-h-[calc(100dvh-140px)]']}>
		<div class="flex items-center gap-2">
			<div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10" role="progressbar" aria-valuenow={idx} aria-valuemin={0} aria-valuemax={queue.length} aria-label="Haladás">
				<div class="h-full rounded-full bg-brand-500 transition-all duration-300 motion-reduce:transition-none" style="width: {pct}%"></div>
			</div>
			<p class="shrink-0 text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400">{idx + 1}/{queue.length}</p>
		</div>

		<div class="relative mt-4 flex min-h-[168px] flex-col items-center justify-center rounded-[24px] border border-stone-200 bg-white p-6 text-center shadow-sm dark:border-white/10 dark:bg-stone-900">
			{#if canSpeak}
				<button
					type="button"
					onclick={speakPrompt}
					disabled={ttsBusy}
					aria-label="Kiejtés meghallgatása"
					class="absolute top-3 right-3 grid size-8 place-items-center rounded-full bg-stone-100 text-stone-500 transition hover:bg-stone-200 hover:text-ink-900 disabled:opacity-60 dark:bg-white/10 dark:text-stone-300 dark:hover:bg-white/15 dark:hover:text-white"
				>
					{#if ttsBusy}<LoaderCircle size={15} class="animate-spin" aria-hidden="true" />{:else}<Volume2 size={16} aria-hidden="true" />{/if}
				</button>
			{/if}
			<p class="text-[11px] font-bold tracking-widest text-stone-400 uppercase dark:text-stone-500">
				{swapped ? 'Definíció' : 'Kifejezés'}
			</p>
			<p class="mt-2 font-display text-[24px] leading-snug font-extrabold text-balance text-ink-900 sm:text-[28px] dark:text-white">
				{promptOf(current, swapped)}
			</p>
		</div>

		<form onsubmit={submit} class={['mt-4 space-y-3', embedded ? '' : 'pb-20']}>
			<input
				bind:this={inputEl}
				type="text"
				bind:value
				readonly={result !== null}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				placeholder="Írd be a választ…"
				aria-label="Válasz"
				class={[
					'w-full rounded-2xl border px-4 py-3.5 text-[16px] font-bold outline-none transition placeholder:font-normal placeholder:text-stone-400',
					result === null
						? 'border-stone-300 bg-white text-ink-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 dark:border-white/15 dark:bg-stone-900 dark:text-white dark:focus:ring-brand-500/20'
						: result.correct
							? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-200'
							: 'border-red-500 bg-red-50 text-red-900 dark:border-red-400 dark:bg-red-500/15 dark:text-red-200'
				]}
			/>

			{#if result !== null}
				<div
					class={[
						'flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[14px] font-semibold',
						result.correct
							? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
							: 'bg-red-500/10 text-red-800 dark:text-red-200'
					]}
				>
					{#if result.correct}
						<Check size={18} strokeWidth={3} class="mt-0.5 shrink-0" aria-hidden="true" />
						<span>
							{result.exact ? 'Helyes válasz!' : `Helyes! Pontos alak: ${result.expected}`}
						</span>
					{:else}
						<X size={18} strokeWidth={3} class="mt-0.5 shrink-0" aria-hidden="true" />
						<span>Helyes válasz: <strong class="font-extrabold">{result.expected}</strong></span>
					{/if}
				</div>
				<Button type="submit" block size="lg">
					Tovább <CornerDownLeft size={16} aria-hidden="true" />
				</Button>
			{:else}
				<div class="flex gap-2">
					<Button variant="outline" size="lg" onclick={giveUp}>Mutasd</Button>
					<Button type="submit" block size="lg" disabled={!value.trim()}>Ellenőrzés</Button>
				</div>
			{/if}
		</form>
	</div>
{/if}
