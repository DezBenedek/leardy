<script lang="ts">
	import { browser } from '$app/environment';
	import { getTutorial } from '$lib/tutorial/controller.svelte';
	import { createBackNavigation } from '$lib/platform/back-navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Query } from '$lib/state/query.svelte';
	import { contentFetch } from '$lib/content/content-client';
	import { queueProgress } from '$lib/state/progress-outbox.svelte';
	import ScrollableText from '$lib/ui/ScrollableText.svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import Button from '$lib/ui/Button.svelte';
	import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, CircleX, Dices, Layers, ListChecks, RotateCcw, ScrollText, Trophy } from '@lucide/svelte';
	import QuizModal from '$lib/components/QuizModal.svelte';
	import QuizRunner, { type QuizMiss } from '$lib/components/QuizRunner.svelte';
	import QuizMistakeList from '$lib/components/QuizMistakeList.svelte';
	import type { LessonPage, Package, QuizQuestion } from '$lib/curriculum/curriculum';
	import { markLessonOpened } from '$lib/curriculum/lesson-history';
	import IconButton from '$lib/ui/IconButton.svelte';
	import { lessonSections } from '$lib/curriculum/lesson-content';
	import LessonContent from './lesson/LessonContent.svelte';
	import InlineSectionQuiz from './lesson/InlineSectionQuiz.svelte';

	type ReaderSection = ReturnType<typeof lessonSections>[number];

	const tutorial = getTutorial();
	let {
		lessonPage,
		quizVersion,
		offline = false,
		onBusyChange,
		onBack
	}: {
		lessonPage: LessonPage;
		quizVersion: string;
		offline?: boolean;
		onBusyChange?: (busy: boolean) => void;
		onBack?: () => void;
	} = $props();

	type LessonStep =
		| { kind: 'read'; id: string; slug: string; title: string; sectionIndex: number; section: ReaderSection; nextQuizCount: number }
		| { kind: 'quiz'; id: string; slug: string; title: string; sectionIndex: number; section: ReaderSection | null; questions: QuizQuestion[] }
		| { kind: 'summary'; id: string; title: string };

	let sections = $derived(lessonSections(lessonPage.lesson));
	let allQuestions = $derived(lessonPage.quizzes.flatMap((q) => q.questions));

	function sectionQuestions(slug: string): QuizQuestion[] {
		return lessonPage.quizzes
			.flatMap((q) => q.questions.map((question) => ({ question, quiz: q })))
			.filter(({ question, quiz }) => (question.sectionSlug || quiz.section_slug) === slug)
			.map(({ question }) => question);
	}

	/** Olyan kérdések, amelyek nem kötődnek egyetlen meglévő bekezdéshez sem. */
	let unassignedQuestions = $derived.by(() => {
		const slugs = new Set(sections.map((s) => s.slug));
		return lessonPage.quizzes
			.flatMap((q) => q.questions.map((question) => ({ question, quiz: q })))
			.filter(({ question, quiz }) => {
				const slug = question.sectionSlug || quiz.section_slug;
				return !slug || !slugs.has(slug);
			})
			.map(({ question }) => question);
	});

	/** Léptetős folyamat: bekezdés -> azonnali ellenőrzés -> következő bekezdés -> ... -> összegzés. */
	let steps = $derived.by<LessonStep[]>(() => {
		const list: LessonStep[] = [];
		sections.forEach((section, idx) => {
			const secQ = sectionQuestions(section.slug);
			list.push({
				kind: 'read',
				id: `read:${section.slug}`,
				slug: section.slug,
				title: section.title,
				sectionIndex: idx,
				section,
				nextQuizCount: secQ.length
			});
			if (secQ.length > 0) {
				list.push({
					kind: 'quiz',
					id: `quiz:${section.slug}`,
					slug: section.slug,
					title: section.title,
					sectionIndex: idx,
					section,
					questions: secQ
				});
			}
		});
		if (unassignedQuestions.length > 0) {
			list.push({
				kind: 'quiz',
				id: 'quiz:__unassigned__',
				slug: '__unassigned__',
				title: 'További kérdések',
				sectionIndex: -1,
				section: null,
				questions: unassignedQuestions
			});
		}
		list.push({ kind: 'summary', id: 'summary', title: 'Összegzés' });
		return list;
	});

	let quizBlockIds = $derived(
		steps.filter((s): s is Extract<LessonStep, { kind: 'quiz' }> => s.kind === 'quiz').map((s) => s.slug)
	);

	/** Nézetmód: alapértelmezetten léptetős, 1 koppintással váltható teljes szövegre. */
	let viewMode = $state<'guided' | 'full'>('guided');
	let stepIdx = $state(0);
	let direction = $state<'next' | 'prev'>('next');
	let peekSection = $state<ReaderSection | null>(null);
	let blockResults = $state<Record<string, { score: number; total: number; missed: QuizMiss[]; missedQuestions: QuizQuestion[] }>>({});
	let summaryReviewOpen = $state(false);
	let autoReported = $state(false);
	let initedFor = '';

	let currentStep = $derived(steps[Math.min(stepIdx, Math.max(0, steps.length - 1))]);
	let totalScore = $derived(quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.score ?? 0), 0));
	let totalQuizQuestions = $derived(quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.total ?? 0), 0));
	let summaryPct = $derived(totalQuizQuestions > 0 ? Math.round((totalScore / totalQuizQuestions) * 100) : 100);
	let allMissed = $derived(quizBlockIds.flatMap((id) => blockResults[id]?.missed ?? []));
	let allMissedQuestions = $derived(quizBlockIds.flatMap((id) => blockResults[id]?.missedQuestions ?? []));

	function stepStorageKey(id: string) {
		return `leardy-lesson-step:${id}`;
	}

	function readSavedStep(id: string, maxLen: number): number {
		if (!browser) return 0;
		try {
			const raw = localStorage.getItem(stepStorageKey(id));
			if (raw === null) return 0;
			const parsed = Number.parseInt(raw, 10);
			return Number.isInteger(parsed) && parsed >= 0 && parsed < maxLen ? parsed : 0;
		} catch {
			return 0;
		}
	}

	$effect(() => {
		const id = lessonPage.lesson.id;
		const key = `${id}#${sections.map((s) => s.slug).join('|')}`;
		if (initedFor === key) return;
		initedFor = key;
		blockResults = {};
		autoReported = false;
		peekSection = null;
		let hash = '';
		try {
			hash = decodeURIComponent(page.url.hash.slice(1) || (offline ? page.url.searchParams.get('section') ?? '' : ''));
		} catch {
			/* Hibás horgony. */
		}
		const fromHash = hash ? steps.findIndex((s) => s.kind === 'read' && s.slug === hash) : -1;
		stepIdx = fromHash >= 0 ? fromHash : readSavedStep(id, steps.length);
	});

	/* Pozíció mentése újranyitáshoz. */
	$effect(() => {
		const id = lessonPage.lesson.id;
		const value = stepIdx;
		if (!browser || !initedFor) return;
		try {
			if (value <= 0 || value >= steps.length - 1) localStorage.removeItem(stepStorageKey(id));
			else localStorage.setItem(stepStorageKey(id), String(value));
		} catch { /* Nem kritikus. */ }
	});

	function goToStep(next: number) {
		const clamped = Math.min(Math.max(next, 0), Math.max(0, steps.length - 1));
		if (clamped === stepIdx) return;
		direction = clamped > stepIdx ? 'next' : 'prev';
		peekSection = null;
		stepIdx = clamped;
		if (browser) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
	}

	function goPrev() {
		if (stepIdx <= 0) exitLesson();
		else goToStep(stepIdx - 1);
	}

	function goNext() {
		if (stepIdx + 1 < steps.length) goToStep(stepIdx + 1);
		else exitLesson();
	}

	/* PC-n nyilakkal is lehet léptetni, ha nem inputban áll a kurzor. */
	$effect(() => {
		if (!browser || viewMode !== 'guided') return;
		if (quizModal !== null || peekSection !== null) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
			if (e.key === 'ArrowRight' && currentStep?.kind === 'read') {
				e.preventDefault();
				goNext();
			} else if (e.key === 'ArrowLeft' && stepIdx > 0) {
				e.preventDefault();
				goPrev();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	/** Nagy modalban megnyitott teljes lecke kvíz. */
	let quizModal = $state<{ title: string; questions: QuizQuestion[]; version: string } | null>(null);
	$effect(() => { onBusyChange?.(quizModal !== null); });
	function openQuiz(title: string, questions: QuizQuestion[]) {
		quizModal = { title, questions, version: quizVersion };
	}

	/* Utoljára megnyitott lecke naplózása a Tanulás oldal Folytatás gombjához. */
	$effect(() => {
		const id = lessonPage.lesson.id;
		const title = lessonPage.lesson.title;
		if (id) markLessonOpened(id, title);
	});

	$effect(() => tutorial?.register('lesson', {
		prepare(step) {
			if (step.id === 'lesson-quiz') {
				// A teljes lecke kvíz gomb a teljes szöveg nézet alján van megjelölve:
				// a léptetős összegzés csak végigjátszás után létezik, az ugrás oda nem megbízható.
				viewMode = 'full';
			} else if (step.id === 'lesson-view-toggle') {
				// A nézetváltó gomb a fejlécben mindkét nézetben látszik: a lépéshez a gombot kell megnyomni, a nézetet nem állítjuk előre.
			} else if (step.id === 'section-quiz') {
				viewMode = 'guided';
				const qIdx = steps.findIndex((s) => s.kind === 'quiz');
				if (qIdx >= 0) stepIdx = qIdx;
			} else {
				viewMode = 'guided';
				stepIdx = 0;
			}
		},
		close() { quizModal = null; peekSection = null; }
	}));

	const goBack = createBackNavigation(() => resolve('/tanulas'), {
		accept: (url) => url.pathname === resolve('/')
			|| url.pathname === resolve('/tantargy/[id]', { id: lessonPage.subject.id })
			|| url.pathname === resolve('/tanulas/szerkeszto')
			|| url.pathname.startsWith(`${resolve('/tanterem')}/`)
	});
	const exitLesson = $derived(onBack ?? goBack);

	async function reportProgress(score: number, total: number) {
		await queueProgress(lessonPage.lesson.id, quizModal?.version ?? quizVersion, score, total);
	}

	function onBlockComplete(blockId: string, score: number, total: number, missed: QuizMiss[], missedQuestions: QuizQuestion[]) {
		blockResults = { ...blockResults, [blockId]: { score, total, missed, missedQuestions } };
		if (!autoReported && quizBlockIds.length > 0) {
			const allDone = quizBlockIds.every((id) => blockResults[id] !== undefined);
			if (allDone) {
				autoReported = true;
				const sumScore = quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.score ?? 0), 0);
				const sumTotal = quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.total ?? 0), 0);
				if (sumTotal > 0) void reportProgress(sumScore, sumTotal);
			}
		}
		goNext();
	}

	/** A leckéhez csatolt saját csomagok. */
	const relatedQ = new Query<Package[]>();
	let related = $derived(relatedQ.data ?? []);
	$effect(() => {
		const id = lessonPage.lesson.id;
		relatedQ.load(`packages:attached:${id}`, async (cached) => {
			const response = await contentFetch(`/api/packages?attachedTo=${encodeURIComponent(id)}`, cached);
			if (!response.ok) throw new Error(`http ${response.status}`);
			return (await response.json()).packages ?? [];
		});
	});
</script>

<svelte:head>
	<title>{lessonPage.lesson.title} | Leardy</title>
	<meta name="description" content="{lessonPage.lesson.title} lecke." />
</svelte:head>

<div
	class="sticky top-0 z-30 -mx-4 border-b border-stone-200/70 bg-white/95 backdrop-blur-xl sm:-mx-6 lg:-mx-8 dark:border-white/10 dark:bg-stone-950/95"
	style="padding-top: env(safe-area-inset-top);"
>
	<div class="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 py-2 sm:px-6 lg:px-8">
		<IconButton ariaLabel="Vissza a tananyagokhoz" size={44} onclick={exitLesson}>
			<ArrowLeft size={21} />
		</IconButton>
		<div class="min-w-0 flex-1">
			<h1 class="font-display truncate text-[18px] leading-tight font-extrabold tracking-tight text-ink-900 sm:text-[20px] dark:text-white">
				<ScrollableText text={lessonPage.lesson.title} lines={1} />
			</h1>
			<p class="truncate text-[12px] font-medium text-stone-500 dark:text-stone-400">
				{#if viewMode === 'full'}
					{lessonPage.material.title} · Teljes szöveg
				{:else}
					{lessonPage.material.title} · {stepIdx + 1} / {steps.length} lépés
				{/if}
			</p>
		</div>
		<IconButton
			tutorialId="lesson-view-toggle"
			ariaLabel={viewMode === 'guided' ? 'Váltás teljes szöveg nézetre' : 'Váltás léptetős tanulásra'}
			title={viewMode === 'guided' ? 'Teljes szöveg' : 'Léptetős tanulás'}
			size={44}
			onclick={() => {
				viewMode = viewMode === 'guided' ? 'full' : 'guided';
				tutorial?.signal('lesson-view-toggle');
				if (browser) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
			}}
		>
			{#if viewMode === 'guided'}
				<ScrollText size={20} />
			{:else}
				<ListChecks size={20} />
			{/if}
		</IconButton>
	</div>

	{#if viewMode === 'guided' && steps.length > 1}
		<div class="mx-auto flex w-full max-w-3xl items-center gap-1 px-4 pb-2.5 sm:px-6 lg:px-8" role="tablist" aria-label="Lecke lépései">
			{#each steps as s, i (s.id)}
				{@const isCurrent = i === stepIdx}
				{@const isPassed = i < stepIdx}
				<button
					type="button"
					role="tab"
					aria-selected={isCurrent}
					aria-label={`${i + 1}. lépés: ${s.kind === 'quiz' ? 'Ellenőrzés - ' : ''}${s.title}`}
					onclick={() => goToStep(i)}
					class="group flex h-3 min-w-0 flex-1 cursor-pointer items-center py-0.5"
				>
					<span
						class={[
							'block h-1.5 w-full rounded-full transition-all duration-300',
							isCurrent
								? 'bg-ink-900 dark:bg-white'
								: isPassed
									? 'bg-brand-500 dark:bg-brand-400'
									: 'bg-stone-200 group-hover:bg-stone-300 dark:bg-white/10 dark:group-hover:bg-white/20'
						]}
					></span>
				</button>
			{/each}
		</div>
	{/if}
</div>

{#if viewMode === 'full'}
	<!-- Teljes szöveg nézet (gyors átolvasáshoz, kereséshez) -->
	<div class="anim-quiz-in mt-5 space-y-8">
		{#each sections as section, index (section.slug)}
			<section id={section.slug} class="scroll-mt-20">
				<div class="mb-2.5 flex items-center gap-2.5">
					<span
						class="grid size-7 shrink-0 place-items-center rounded-xl bg-brand-50 text-[12px] font-extrabold text-brand-600 tabular-nums dark:bg-brand-500/20 dark:text-brand-300"
						aria-hidden="true"
					>
						{index + 1}
					</span>
					<h2 class="font-display min-w-0 flex-1 text-[20px] leading-snug font-extrabold tracking-tight text-ink-900 sm:text-[22px] dark:text-white">
						{section.title}
					</h2>
				</div>
				<div class="leardy-md reader-full">
					<LessonContent doc={section.doc} md={section.md} />
				</div>
			</section>
		{/each}

		{#if allQuestions.length > 0}
			<section data-tutorial="lesson-quiz" class="rounded-3xl border border-stone-200 bg-white p-5 dark:border-white/10 dark:bg-stone-900">
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div class="min-w-0">
						<h2 class="font-display text-[17px] font-extrabold tracking-tight text-ink-900 dark:text-white">
							Teljes lecke kvíz
						</h2>
						<p class="mt-0.5 text-[13px] font-medium text-stone-500 dark:text-stone-400">
							Mind a(z) {allQuestions.length} kérdés vegyesen, egy menetben.
						</p>
					</div>
					<Button onclick={() => openQuiz('Teljes lecke kvíz', allQuestions)}>
						<Dices size={18} /> Gyakorlás
					</Button>
				</div>
			</section>
		{/if}

		{#if related.length > 0}
			{@render relatedDecks()}
		{/if}
	</div>
{:else if currentStep}
	<!-- Léptetős tanulási folyamat -->
	{#key currentStep.id}
		<div class={['mt-5', direction === 'next' ? 'anim-step-next' : 'anim-step-prev']}>
			{#if currentStep.kind === 'read'}
				<article data-tutorial={currentStep.sectionIndex === 0 ? 'lesson-section' : undefined}>
					<div class="mb-3 flex items-center gap-2.5">
						<span
							class="grid size-7 shrink-0 place-items-center rounded-xl bg-brand-50 text-[12px] font-extrabold text-brand-600 tabular-nums dark:bg-brand-500/20 dark:text-brand-300"
							aria-hidden="true"
						>
							{currentStep.sectionIndex + 1}
						</span>
						<h2 class="font-display min-w-0 flex-1 text-[22px] leading-snug font-extrabold tracking-tight text-ink-900 sm:text-[24px] dark:text-white">
							{currentStep.title}
						</h2>
					</div>
					<div class="leardy-md reader-full">
						<LessonContent doc={currentStep.section.doc} md={currentStep.section.md} />
					</div>
				</article>
			{:else if currentStep.kind === 'quiz'}
				<InlineSectionQuiz
					questions={currentStep.questions}
					sectionTitle={currentStep.title}
					tutorialId={currentStep.sectionIndex === 0 ? 'section-quiz' : undefined}
					onPeekText={currentStep.section ? () => (peekSection = currentStep.section) : undefined}
					onComplete={(score, total, missed, missedQuestions) => onBlockComplete(currentStep.slug, score, total, missed, missedQuestions)}
				/>
			{:else}
				<!-- Letisztult, doboz nélküli összegzés -->
				<section aria-label="Lecke összegzése" class="mx-auto max-w-md pt-6 text-center">
					{#if totalQuizQuestions > 0}
						<div class="relative mx-auto grid size-36 place-items-center">
							<svg class="absolute inset-0 size-full -rotate-90" viewBox="0 0 144 144" fill="none" aria-hidden="true">
								<circle cx="72" cy="72" r="64" stroke="currentColor" stroke-width="8" class="text-stone-200 dark:text-white/10" />
								<circle
									cx="72"
									cy="72"
									r="64"
									stroke="currentColor"
									stroke-width="8"
									stroke-linecap={summaryPct > 0 ? 'round' : 'butt'}
									pathLength="100"
									stroke-dasharray={`${summaryPct} 100`}
									class={[
										'transition-all duration-500',
										summaryPct === 100
											? 'text-emerald-500 dark:text-emerald-400'
											: summaryPct >= 75
												? 'text-brand-500 dark:text-brand-400'
												: 'text-amber-500 dark:text-amber-400'
									]}
								/>
							</svg>
							<p class="font-display text-[42px] leading-none font-extrabold tracking-tight text-ink-900 tabular-nums dark:text-white">
								{summaryPct}%
							</p>
							{#if summaryPct === 100}
								<span class="anim-pop absolute right-0 bottom-0 grid size-10 place-items-center rounded-2xl border-4 border-white bg-emerald-500 text-white dark:border-stone-950">
									<Trophy size={18} />
								</span>
							{/if}
						</div>
					{:else}
						<span class="anim-pop mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300">
							<Check size={28} strokeWidth={2.5} />
						</span>
					{/if}

					<h2 class="font-display mt-5 text-[26px] leading-tight font-extrabold tracking-tight text-ink-900 dark:text-white">
						{#if totalQuizQuestions > 0 && summaryPct === 100}
							Hibátlan!
						{:else if totalQuizQuestions > 0 && summaryPct >= 80}
							Szép munka!
						{:else}
							Átvetted a leckét
						{/if}
					</h2>
					<p class="mt-1.5 text-[14px] font-medium text-stone-500 dark:text-stone-400">
						{#if totalQuizQuestions > 0}
							<span class="font-extrabold text-ink-900 tabular-nums dark:text-white">{totalScore}/{totalQuizQuestions}</span> helyes válasz
						{:else}
							{sections.length} bekezdés elolvasva
						{/if}
					</p>

					<div class="mt-6 grid gap-2">
						{#if allMissedQuestions.length > 0}
							<Button size="lg" block onclick={() => openQuiz('Rontott kérdések', allMissedQuestions)}>
								<RotateCcw size={17} /> Rontottak újrázása ({allMissedQuestions.length})
							</Button>
						{/if}
						{#if allQuestions.length > 0}
							<div data-tutorial="lesson-quiz">
								<Button
									size="lg"
									variant={allMissedQuestions.length > 0 ? 'outline' : 'primary'}
									block
									onclick={() => openQuiz('Teljes lecke kvíz', allQuestions)}
								>
									<Dices size={17} /> Teljes lecke kvíz ({allQuestions.length})
								</Button>
							</div>
						{/if}
					</div>
				</section>

				{#if allMissed.length > 0}
					<div class="mx-auto mt-5 max-w-md rounded-2xl border border-stone-200 bg-stone-50 dark:border-white/10 dark:bg-white/5">
						<button
							type="button"
							aria-expanded={summaryReviewOpen}
							onclick={() => (summaryReviewOpen = !summaryReviewOpen)}
							class="flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-4 py-3 text-left"
						>
							<CircleX size={17} class="shrink-0 text-red-500 dark:text-red-400" />
							<span class="min-w-0 flex-1 text-[14px] font-bold text-ink-900 dark:text-white">Mit rontottam?</span>
							<span class="text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400">{allMissed.length}</span>
							<ChevronDown
								size={17}
								class={['shrink-0 text-stone-400 transition-transform duration-200', summaryReviewOpen && 'rotate-180']}
							/>
						</button>
						{#if summaryReviewOpen}
							<div class="anim-feedback-in px-3 pb-3">
								<QuizMistakeList missed={allMissed} />
							</div>
						{/if}
					</div>
				{/if}

				{#if related.length > 0}
					<div class="mx-auto mt-8 max-w-md">
						{@render relatedDecks()}
					</div>
				{/if}
			{/if}
		</div>
	{/key}

	<div aria-hidden="true" class="h-24"></div>

	<!-- Rögzített alsó léptető sáv -->
	<div class="fixed inset-x-0 bottom-0 z-40" role="navigation" aria-label="Lecke léptető">
		<div
			class="border-t border-stone-200 bg-white/95 backdrop-blur-xl dark:border-white/10 dark:bg-stone-950/95"
			style="padding-bottom: max(0.75rem, var(--app-safe-area-bottom));"
		>
			<div class="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-4 pt-2.5 sm:px-6">
				<button
					type="button"
					onclick={goPrev}
					aria-label={stepIdx === 0 ? 'Kilépés a leckéből' : 'Előző lépés'}
					class="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-4 py-2.5 text-[14px] font-bold text-ink-900 transition hover:bg-stone-50 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:border-white/10 dark:bg-stone-900 dark:text-white dark:hover:bg-white/5"
				>
					<ArrowLeft size={16} aria-hidden="true" />
					Vissza
				</button>

				{#if currentStep.kind === 'read'}
					<button
						type="button"
						onclick={goNext}
						class="flex items-center gap-1.5 rounded-full bg-ink-900 px-5 py-2.5 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
					>
						Tovább
						<ArrowRight size={16} aria-hidden="true" />
					</button>
				{:else if currentStep.kind === 'quiz'}
					{@const done = blockResults[currentStep.slug] !== undefined}
					<button
						type="button"
						onclick={goNext}
						class={[
							'flex items-center gap-1.5 rounded-full px-5 py-2.5 text-[14px] font-bold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100',
							done
								? 'bg-ink-900 text-white hover:opacity-90 dark:bg-white dark:text-ink-900'
								: 'border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 dark:border-white/10 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-white/5'
						]}
					>
						{done ? 'Tovább' : 'Kihagyás'}
						<ArrowRight size={16} aria-hidden="true" />
					</button>
				{:else}
					<button
						type="button"
						onclick={exitLesson}
						class="flex items-center gap-1.5 rounded-full bg-ink-900 px-5 py-2.5 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
					>
						Befejezés
						<Check size={16} aria-hidden="true" />
					</button>
				{/if}
			</div>
		</div>
	</div>
{/if}

{#snippet relatedDecks()}
	<section aria-label="Kártyacsomagok">
		<h2 class="font-display px-1 text-[17px] font-extrabold tracking-tight text-ink-900 dark:text-white">
			Kártyacsomagok
		</h2>
		<div class="mt-2 grid gap-2">
			{#each related as pkg (pkg.quizId)}
				<a
					href={resolve('/kartyak/[id]', { id: pkg.quizId })}
					class="group flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 transition hover:border-brand-300 hover:shadow-sm active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 dark:border-white/10 dark:bg-stone-900 dark:hover:border-white/20"
				>
					<span class="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300" aria-hidden="true">
						<Layers size={18} />
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[15px] font-bold text-ink-900 dark:text-white">
							{pkg.title}
						</span>
						<span class="mt-0.5 block text-[12px] font-medium text-stone-500 dark:text-stone-400">
							{pkg.mine ? 'Saját' : pkg.quizId.startsWith('deck:') ? 'Publikált tanári' : 'Hivatalos'} kártyacsomag · {pkg.questionCount} kártya{#if !pkg.mine && pkg.quizId.startsWith('deck:') && pkg.ownerName} · {pkg.ownerName}{/if}
						</span>
					</span>
					<ChevronRight size={17} class="shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500 motion-reduce:transition-none dark:text-stone-600" />
				</a>
			{/each}
		</div>
	</section>
{/snippet}

<!-- Szöveg megtekintése kvíz közben (puskázás nélkül nem vész el a kvíz) -->
<Sheet open={peekSection !== null} label="Bekezdés szövege" title={peekSection?.title ?? 'Szöveg'} onClose={() => (peekSection = null)}>
	{#if peekSection}
		<div class="leardy-md reader-full mt-2 max-h-[65dvh] overflow-y-auto pr-1">
			<LessonContent doc={peekSection.doc} md={peekSection.md} />
		</div>
	{/if}
</Sheet>

<QuizModal open={quizModal !== null} label={quizModal?.title ?? 'Kvíz'} title={quizModal?.title} onClose={() => (quizModal = null)}>
	{#if quizModal}
		{#key quizModal.title + quizModal.questions.map((q) => q.id).join(',')}
			<QuizRunner
				questions={quizModal.questions}
				title={quizModal.title}
				onExit={() => (quizModal = null)}
				onDone={(score, total) => reportProgress(score, total)}
			/>
		{/key}
	{/if}
</QuizModal>

<style>
	.leardy-md :global(h2),
	.leardy-md :global(h3) {
		font-weight: 800;
		letter-spacing: -0.01em;
		color: inherit;
	}
	.leardy-md :global(h2) {
		font-size: 1.15rem;
		margin: 0.25rem 0 0.5rem;
	}
	.leardy-md :global(h3) {
		font-size: 1.02rem;
		margin: 0.75rem 0 0.4rem;
	}
	.leardy-md :global(p) {
		font-size: 0.95rem;
		line-height: 1.7;
		color: var(--color-ink-600, #44403c);
		margin: 0.4rem 0;
	}
	:global(.dark) .leardy-md :global(p) {
		color: var(--color-stone-300, #d6d3d1);
	}
	.leardy-md :global(ul) {
		list-style: disc;
		padding-left: 1.4rem;
		margin: 0.5rem 0;
		display: grid;
		gap: 0.3rem;
		font-size: 0.95rem;
		line-height: 1.65;
	}
	/* Olvasónézet: doboz nélkül, a Beállításokban állítható betűmérettel. */
	.reader-full :global(h2) {
		font-size: calc(1.3rem * var(--reader-scale, 1));
		margin: 0.5rem 0 0.75rem;
	}
	.reader-full :global(h3) {
		font-size: calc(1.15rem * var(--reader-scale, 1));
		margin: 1rem 0 0.5rem;
	}
	.reader-full :global(p) {
		font-size: calc(1.075rem * var(--reader-scale, 1));
		line-height: 1.8;
		margin: 0.6rem 0;
	}
	.reader-full :global(ul) {
		font-size: calc(1.05rem * var(--reader-scale, 1));
		line-height: 1.75;
	}
</style>
