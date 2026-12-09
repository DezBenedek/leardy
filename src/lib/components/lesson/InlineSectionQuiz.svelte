<script lang="ts">
	import { untrack } from 'svelte';
	import { ArrowRight, Check, ChevronDown, CircleCheck, CircleX, RotateCcw, Sparkles, Trophy } from '@lucide/svelte';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import { correctQuizAnswer as correctOf, formatQuizAnswer, isQuizAnswerCorrect as isCorrect } from '$lib/quiz/quiz-answers';
	import { gameFor } from '$lib/question-types/components';
	import { prepareQuestion } from '$lib/question-types/registry';
	import type { GameQuestion } from '$lib/games/types';
	import QuestionImage from '$lib/components/quiz/QuestionImage.svelte';
	import QuizMistakeList from '$lib/components/QuizMistakeList.svelte';
	import Button from '$lib/ui/Button.svelte';

	/* Bekezdés alá ágyazott mini-kvíz: görgetés közben rögtön kitölthető,
	   felugró ablak nélkül, minden kérdéstípussal. */

	interface Props {
		questions: QuizQuestion[];
		sectionTitle: string;
		tutorialId?: string;
		onComplete?: (score: number, total: number) => void;
	}

	let { questions, sectionTitle, tutorialId, onComplete }: Props = $props();

	const reviewId = $props.id();

	let idx = $state(0);
	let answers = $state<Record<string, string>>({});
	let finished = $state(false);
	let notified = $state(false);
	let reviewOpen = $state(false);
	let runQuestions = $state<QuizQuestion[] | null>(null);
	let gameQuestions = $state<Record<string, GameQuestion>>({});

	let active = $derived(runQuestions ?? questions);
	let retryRound = $derived(runQuestions !== null);
	let current = $derived(active[Math.min(idx, active.length - 1)]);
	let answered = $derived(
		current && answers[current.id] !== undefined ? answers[current.id] : undefined
	);

	function prepareRun() {
		const list = runQuestions ?? questions;
		gameQuestions = Object.fromEntries(list.map((q) => [q.id, prepareQuestion(q)]));
	}

	$effect(() => {
		void questions.length;
		void questions.map((q) => q.id).join(',');
		untrack(() => {
			runQuestions = null;
			idx = 0;
			answers = {};
			finished = false;
			notified = false;
			reviewOpen = false;
			prepareRun();
		});
	});

	let score = $derived(active.filter((q) => isCorrect(q, answers[q.id])).length);
	let pct = $derived(active.length > 0 ? Math.round((score / active.length) * 100) : 0);

	function prettyCorrect(q: QuizQuestion): string {
		return formatQuizAnswer(q, correctOf(q));
	}

	function prettyMine(q: QuizQuestion): string {
		const ans = answers[q.id];
		if (ans === undefined) return 'nincs válasz';
		return formatQuizAnswer(q, ans);
	}

	let missed = $derived(
		active
			.filter((q) => !isCorrect(q, answers[q.id]))
			.map((q) => ({ question: q.question_text, mine: prettyMine(q), correct: prettyCorrect(q) }))
	);
	let showMissedRetry = $derived(missed.length > 0 && missed.length < active.length);

	$effect(() => {
		if (finished && !notified && active.length > 0) {
			notified = true;
			if (!retryRound) onComplete?.(score, active.length);
		}
	});

	function answer(a: string) {
		if (!current || answers[current.id] !== undefined || finished) return;
		answers[current.id] = a;
	}

	function next() {
		if (idx >= active.length - 1) finished = true;
		else idx += 1;
	}

	function startRun(nextQuestions: QuizQuestion[] | null) {
		runQuestions = nextQuestions;
		idx = 0;
		answers = {};
		finished = false;
		notified = false;
		reviewOpen = false;
		prepareRun();
	}

	function retryMissed() {
		const list = active.filter((q) => !isCorrect(q, answers[q.id]));
		if (list.length === 0 || list.length >= active.length) return;
		startRun(list);
	}
</script>

{#if active.length > 0}
	<div
		data-tutorial={tutorialId}
		aria-label="Ellenőrzés: {sectionTitle}"
		class={[
			'mt-5 overflow-hidden rounded-3xl border transition-colors',
			finished && score === active.length
				? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-500/10'
				: 'border-stone-200 bg-stone-50/70 dark:border-white/10 dark:bg-white/[0.03]'
		]}
	>
		<!-- Fejléc + haladási csík -->
		<div class="flex items-center justify-between gap-2 border-b border-stone-200/70 px-4 py-2.5 sm:px-5 dark:border-white/10">
			<div class="flex min-w-0 items-center gap-2">
				{#if finished && score === active.length}
					<span class="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-500 text-white" aria-hidden="true">
						<Check size={14} strokeWidth={3} />
					</span>
				{:else}
					<span class="grid size-6 shrink-0 place-items-center rounded-full bg-brand-500/15 text-brand-600 dark:bg-brand-500/25 dark:text-brand-300" aria-hidden="true">
						<Sparkles size={13} />
					</span>
				{/if}
				<span class="truncate text-[13px] font-extrabold tracking-tight text-ink-900 dark:text-white">
					Gyors ellenőrzés
				</span>
			</div>
			<span class="shrink-0 text-[12px] font-bold text-stone-500 tabular-nums dark:text-stone-400">
				{#if finished}
					{score}/{active.length} helyes
				{:else}
					{idx + 1} / {active.length}
				{/if}
			</span>
		</div>

		{#if !finished}
			<div class="h-1 w-full bg-stone-200/70 dark:bg-white/5" aria-hidden="true">
				<div
					class="h-full bg-brand-500 transition-all duration-300 motion-reduce:transition-none"
					style="width: {((idx + (answered !== undefined ? 1 : 0)) / active.length) * 100}%"
				></div>
			</div>
		{/if}

		<div class="p-4 sm:p-5">
			{#if finished}
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div class="flex items-center gap-3">
						<span
							class={[
								'grid size-10 shrink-0 place-items-center rounded-2xl',
								score === active.length
									? 'bg-emerald-500 text-white'
									: 'bg-brand-500/15 text-brand-600 dark:bg-brand-500/25 dark:text-brand-300'
							]}
							aria-hidden="true"
						>
							{#if score === active.length}
								<Trophy size={19} />
							{:else}
								<CircleCheck size={19} />
							{/if}
						</span>
						<div>
							<p class="text-[15px] font-extrabold text-ink-900 dark:text-white">
								{score === active.length ? 'Hibátlan!' : pct >= 80 ? 'Szép munka!' : 'Ellenőrzés kész'}
							</p>
							<p class="text-[13px] font-medium text-stone-500 dark:text-stone-400">
								{score}/{active.length} helyes válasz ({pct}%){#if retryRound} · csak a rontottak{/if}
							</p>
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						{#if showMissedRetry}
							<Button size="sm" onclick={retryMissed}>
								<RotateCcw size={14} /> Rontottak ({missed.length})
							</Button>
						{/if}
						<Button size="sm" variant="outline" onclick={() => startRun(null)}>
							<RotateCcw size={14} /> Újra
						</Button>
					</div>
				</div>

				{#if missed.length > 0}
					<div class="mt-3 rounded-2xl border border-stone-200 bg-white dark:border-white/10 dark:bg-stone-900/70">
						<button
							type="button"
							aria-expanded={reviewOpen}
							aria-controls={reviewId}
							onclick={() => (reviewOpen = !reviewOpen)}
							class="flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-left"
						>
							<CircleX size={16} class="shrink-0 text-red-500 dark:text-red-400" />
							<span class="min-w-0 flex-1 text-[13px] font-bold text-ink-900 dark:text-white">Mit rontottam?</span>
							<span class="text-[12px] font-bold text-stone-500 tabular-nums dark:text-stone-400">{missed.length}</span>
							<ChevronDown
								size={16}
								class={['shrink-0 text-stone-400 transition-transform duration-200', reviewOpen && 'rotate-180']}
							/>
						</button>
						{#if reviewOpen}
							<div id={reviewId} class="px-3 pb-3">
								<QuizMistakeList {missed} />
							</div>
						{/if}
					</div>
				{/if}
			{:else if current}
				{@const Game = gameFor(current.type)}
				{@const ok = answered !== undefined && isCorrect(current, answered)}
				{#key current.id}
					<p class="text-[16px] leading-snug font-extrabold text-ink-900 sm:text-[17px] dark:text-white">
						{current.question_text}
					</p>
					{#if current.imageUrl && current.type !== 'map'}
						<div class="mt-3"><QuestionImage src={current.imageUrl} /></div>
					{/if}
					<div class="mt-3">
						{#if gameQuestions[current.id]}
							<Game
								q={gameQuestions[current.id]}
								onAnswer={answer}
								picked={answered ?? null}
								correct={answered !== undefined ? correctOf(current) : null}
							/>
						{/if}
					</div>
				{/key}

				{#if answered !== undefined}
					<div class="mt-3 flex flex-wrap items-center justify-between gap-3 pt-1">
						<p class={['flex min-w-0 flex-1 items-start gap-1.5 text-[14px] font-semibold', ok ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300']}>
							{#if ok}
								<CircleCheck size={17} class="mt-0.5 shrink-0" /> Helyes!
							{:else}
								<CircleX size={17} class="mt-0.5 shrink-0" />
								<span>Helyes válasz: {prettyCorrect(current)}</span>
							{/if}
						</p>
						<Button size="md" onclick={next}>
							{idx >= active.length - 1 ? 'Eredmény' : 'Tovább'}
							<ArrowRight size={16} />
						</Button>
					</div>
				{/if}
			{/if}
		</div>
	</div>
{/if}
