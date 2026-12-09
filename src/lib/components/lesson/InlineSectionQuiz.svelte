<script lang="ts">
	import { untrack } from 'svelte';
	import { browser } from '$app/environment';
	import { BookOpen, CircleCheck, CircleX } from '@lucide/svelte';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import { correctQuizAnswer as correctOf, formatQuizAnswer, isQuizAnswerCorrect as isCorrect } from '$lib/quiz/quiz-answers';
	import { gameFor } from '$lib/question-types/components';
	import { prepareQuestion } from '$lib/question-types/registry';
	import type { GameQuestion } from '$lib/games/types';
	import { ADV_MISS_MS, ADV_OK_MS } from '$lib/deck/practice';
	import QuestionImage from '$lib/components/quiz/QuestionImage.svelte';
	import type { QuizMiss } from '$lib/components/QuizRunner.svelte';

	/* Leckébe épített kérdéssor: nincs külön doboz és nincs köztes
	   eredményképernyő. Jó válasznál 0,5 mp, rossznál 2 mp után
	   automatikusan lép a következő kérdésre, a végén pedig tovább a leckében. */

	interface Props {
		questions: QuizQuestion[];
		sectionTitle: string;
		tutorialId?: string;
		onPeekText?: () => void;
		onComplete?: (score: number, total: number, missed: QuizMiss[], missedQuestions: QuizQuestion[]) => void;
	}

	let {
		questions,
		sectionTitle,
		tutorialId,
		onPeekText,
		onComplete
	}: Props = $props();

	const reduced = browser && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	let idx = $state(0);
	let answers = $state<Record<string, string>>({});
	let completed = $state(false);
	let autoTimer: ReturnType<typeof setTimeout> | undefined;
	let autoMs = $state(ADV_OK_MS);
	let gameQuestions = $state<Record<string, GameQuestion>>({});

	let current = $derived(questions[Math.min(idx, Math.max(0, questions.length - 1))]);
	let answered = $derived(
		current && answers[current.id] !== undefined ? answers[current.id] : undefined
	);

	function clearAuto() {
		if (autoTimer !== undefined) {
			clearTimeout(autoTimer);
			autoTimer = undefined;
		}
	}

	function prepareRun() {
		gameQuestions = Object.fromEntries(questions.map((q) => [q.id, prepareQuestion(q)]));
	}

	$effect(() => {
		void questions.length;
		void questions.map((q) => q.id).join(',');
		untrack(() => {
			clearAuto();
			idx = 0;
			answers = {};
			completed = false;
			prepareRun();
		});
	});

	$effect(() => () => clearAuto());

	function prettyCorrect(q: QuizQuestion): string {
		return formatQuizAnswer(q, correctOf(q));
	}

	function prettyMine(q: QuizQuestion): string {
		const ans = answers[q.id];
		if (ans === undefined) return 'nincs válasz';
		return formatQuizAnswer(q, ans);
	}

	function answer(a: string) {
		if (!current || answers[current.id] !== undefined || completed) return;
		answers[current.id] = a;
		clearAuto();
		autoMs = isCorrect(current, a) ? ADV_OK_MS : ADV_MISS_MS;
		autoTimer = setTimeout(advance, autoMs);
	}

	function advance() {
		clearAuto();
		if (idx >= questions.length - 1) {
			if (completed) return;
			completed = true;
			const score = questions.filter((q) => isCorrect(q, answers[q.id])).length;
			const missedQuestions = questions.filter((q) => !isCorrect(q, answers[q.id]));
			const missed: QuizMiss[] = missedQuestions
				.map((q) => ({ question: q.question_text, mine: prettyMine(q), correct: prettyCorrect(q) }));
			onComplete?.(score, questions.length, missed, missedQuestions);
		} else {
			idx += 1;
		}
	}
</script>

{#if questions.length > 0 && current}
	{@const Game = gameFor(current.type)}
	{@const ok = answered !== undefined && isCorrect(current, answered)}

	<div data-tutorial={tutorialId} aria-label="Gyakorlás: {sectionTitle}">
		<div class="mb-4 flex items-center justify-between gap-3">
			<span class="min-w-0 truncate text-[13px] font-bold text-stone-500 dark:text-stone-400">
				{sectionTitle} · <span class="tabular-nums">{idx + 1}/{questions.length}</span>
			</span>
			{#if onPeekText}
				<button
					type="button"
					onclick={onPeekText}
					class="flex shrink-0 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1 text-[12px] font-bold text-stone-600 transition hover:bg-stone-50 active:scale-95 dark:border-white/10 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-white/5"
				>
					<BookOpen size={13} aria-hidden="true" />
					Szöveg
				</button>
			{/if}
		</div>

		{#key current.id}
			<div class="anim-quiz-in">
				<p class="text-[19px] leading-snug font-extrabold text-balance text-ink-900 sm:text-[21px] dark:text-white">
					{current.question_text}
				</p>
				{#if current.imageUrl && current.type !== 'map'}
					<div class="mt-3"><QuestionImage src={current.imageUrl} /></div>
				{/if}
				<div class="mt-4">
					{#if gameQuestions[current.id]}
						<Game
							q={gameQuestions[current.id]}
							onAnswer={answer}
							picked={answered ?? null}
							correct={answered !== undefined ? correctOf(current) : null}
						/>
					{/if}
				</div>
			</div>
		{/key}

		{#if answered !== undefined}
			<div class="anim-feedback-in mt-4">
				<p class={['flex items-start gap-1.5 text-[14px] font-semibold', ok ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300']}>
					{#if ok}
						<CircleCheck size={17} class="mt-0.5 shrink-0" /> Helyes!
					{:else}
						<CircleX size={17} class="mt-0.5 shrink-0" />
						<span>Helyes válasz: {prettyCorrect(current)}</span>
					{/if}
				</p>
				{#if !reduced}
					<div class="mt-2.5 h-1 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10" aria-hidden="true">
						{#key current.id + (answered ?? '')}
							<div
								class={['anim-auto-fill h-full rounded-full', ok ? 'bg-emerald-500' : 'bg-red-500']}
								style="animation-duration: {autoMs}ms"
							></div>
						{/key}
					</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}
