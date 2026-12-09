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
	import { ArrowLeft, ArrowRight, Check, ChevronRight, Dices, Layers } from '@lucide/svelte';
	import QuizModal from '$lib/components/QuizModal.svelte';
	import QuizRunner from '$lib/components/QuizRunner.svelte';
	import type { LessonPage, Package, QuizQuestion } from '$lib/curriculum/curriculum';
	import { markLessonOpened } from '$lib/curriculum/lesson-history';
	import IconButton from '$lib/ui/IconButton.svelte';
	import { lessonSections } from '$lib/curriculum/lesson-content';
	import LessonContent from './lesson/LessonContent.svelte';

	const tutorial = getTutorial();
	let { lessonPage, quizVersion, offline = false, onBusyChange, onBack }: { lessonPage: LessonPage; quizVersion: string; offline?: boolean; onBusyChange?: (busy: boolean) => void; onBack?: () => void } = $props();

	let sections = $derived(lessonSections(lessonPage.lesson));
	let total = $derived(sections.length);
	let allQuestions = $derived(lessonPage.quizzes.flatMap((q) => q.questions));

	/* Lapozó állapot: -1 a borító, egyébként az aktuális bekezdés indexe. */
	let step = $state(-1);
	let initedFor = '';
	const atCover = $derived(step < 0);
	const current = $derived(step >= 0 && step < total ? sections[step] : null);

	function stepStorageKey(id: string) {
		return `leardy-lesson-step:${id}`;
	}

	function readSavedStep(id: string): number {
		if (!browser) return -1;
		try {
			const raw = localStorage.getItem(stepStorageKey(id));
			if (raw === null) return -1;
			const parsed = Number.parseInt(raw, 10);
			return Number.isInteger(parsed) && parsed >= 0 && parsed < total ? parsed : -1;
		} catch {
			return -1;
		}
	}

	$effect(() => {
		const id = lessonPage.lesson.id;
		const key = `${id}#${sections.map((s) => s.slug).join('|')}`;
		if (initedFor === key) return;
		initedFor = key;
		let hash = '';
		try { hash = decodeURIComponent(page.url.hash.slice(1) || (offline ? page.url.searchParams.get('section') ?? '' : '')); } catch { /* Hibás horgony. */ }
		const fromHash = hash ? sections.findIndex((section) => section.slug === hash) : -1;
		step = fromHash >= 0 ? fromHash : readSavedStep(id);
	});

	/* A pozíció megmarad újranyitáskor is. */
	$effect(() => {
		const id = lessonPage.lesson.id;
		const value = step;
		const ready = initedFor !== '';
		if (!browser || !ready) return;
		try {
			if (value < 0) localStorage.removeItem(stepStorageKey(id));
			else localStorage.setItem(stepStorageKey(id), String(value));
		} catch { /* Nem kritikus. */ }
	});

	/* Lapozáskor az oldal tetejére ugrunk, a horgony követi a bekezdést. */
	let announcedStep: number | undefined = undefined;
	$effect(() => {
		const value = step;
		if (!browser) return;
		if (announcedStep !== undefined && announcedStep !== value) {
			window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
			try {
				const url = new URL(window.location.href);
				url.hash = value < 0 ? '' : encodeURIComponent(sections[value]?.slug ?? '');
				history.replaceState(history.state, '', url);
			} catch { /* Nem kritikus. */ }
		}
		announcedStep = value;
	});

	function goStep(next: number) {
		if (total === 0) {
			step = -1;
			return;
		}
		step = Math.min(Math.max(next, -1), total - 1);
	}

	function goPrev() {
		goStep(step <= 0 ? -1 : step - 1);
	}

	function goNext() {
		if (step < 0) goStep(0);
		else if (step + 1 < total) goStep(step + 1);
		else exitLesson();
	}

	function goCover() {
		goStep(-1);
	}

	/* PC-n nyilakkal is lehet lapozni: jobbra előre, balra vissza. */
	$effect(() => {
		if (!browser) return;
		const covered = atCover;
		const quizzing = quizModal !== null;
		if (quizzing) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
			if (e.key === 'ArrowRight') {
				e.preventDefault();
				goNext();
			} else if (e.key === 'ArrowLeft' && !covered) {
				e.preventDefault();
				goPrev();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	/** Nagy modalban megnyitott kvíz. */
	let quizModal = $state<{ title: string; questions: QuizQuestion[]; version: string } | null>(null);
	$effect(() => { onBusyChange?.(quizModal !== null); });
	function openQuiz(title: string, questions: QuizQuestion[]) { quizModal = { title, questions, version: quizVersion }; }

	/* Utoljára megnyitott lecke naplózása a Tanulás oldal Folytatás gombjához. */
	$effect(() => {
		const id = lessonPage.lesson.id;
		const title = lessonPage.lesson.title;
		if (id) markLessonOpened(id, title);
	});

	function sectionQuizCount(slug: string): number {
		return lessonPage.quizzes
			.flatMap((q) => q.questions.map((question) => ({ question, quiz: q })))
			.filter(({ question, quiz }) => (question.sectionSlug || quiz.section_slug) === slug).length;
	}

	function sectionQuestions(slug: string): QuizQuestion[] {
		return lessonPage.quizzes
			.flatMap((q) => q.questions.map((question) => ({ question, quiz: q })))
			.filter(({ question, quiz }) => (question.sectionSlug || quiz.section_slug) === slug)
			.map(({ question }) => question);
	}

	let currentCount = $derived(current ? sectionQuizCount(current.slug) : 0);

	$effect(() => tutorial?.register('lesson', {
		prepare() {
			if (step < 0 && sections.length > 0) step = 0;
		},
		close() { quizModal = null; }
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

{#if atCover}
	<div class="sticky top-0 z-30 -mx-4 border-b border-stone-200/70 bg-white/90 backdrop-blur-xl sm:-mx-6 lg:-mx-8 dark:border-white/10 dark:bg-stone-950/90" style="padding-top: env(safe-area-inset-top);">
		<div class="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 py-1.5">
			<IconButton ariaLabel="Vissza a tananyagokhoz" size={44} onclick={exitLesson}>
				<ArrowLeft size={21} />
			</IconButton>
			<div class="min-w-0 flex-1">
				<p class="truncate text-[17px] font-extrabold tracking-tight text-ink-900 dark:text-white">
					<ScrollableText text={lessonPage.lesson.title} lines={1} />
				</p>
			</div>
			{#if allQuestions.length > 0}
				<IconButton
					ariaLabel="Teljes lecke kvíz: {allQuestions.length} kérdés"
					title="Teljes lecke kvíz"
					size={44}
					onclick={() => openQuiz('Teljes lecke kvíz', allQuestions)}
				>
					<Dices size={20} />
				</IconButton>
			{/if}
		</div>
	</div>

	<div class="mx-auto w-full max-w-xl px-2">
		<div class="grid min-h-[56dvh] place-items-center py-6 text-center">
			<div class="w-full">
				<p class="text-[12px] font-bold tracking-[0.14em] text-stone-500 uppercase dark:text-stone-400">
					{lessonPage.material.title}
				</p>
				<h1 class="font-display mt-2 text-[30px] leading-tight font-extrabold tracking-tight text-balance text-ink-900 sm:text-[34px] dark:text-white">
					{lessonPage.lesson.title}
				</h1>
				<p class="mt-3 text-[13px] font-medium text-stone-500 dark:text-stone-400">
					{total} bekezdés{#if allQuestions.length > 0} · {allQuestions.length} kérdés{/if}
				</p>
			</div>
		</div>
		{#if allQuestions.length > 0}
			<button
				type="button"
				data-tutorial="lesson-quiz"
				onclick={() => openQuiz('Teljes lecke kvíz', allQuestions)}
				class="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3.5 text-[16px] font-bold text-white transition hover:opacity-90 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
			>
				<Dices size={19} aria-hidden="true" />
				Gyakorlás
			</button>
		{/if}
	</div>
{:else if current}
	<div class="sticky top-0 z-30 -mx-4 border-b border-stone-200/70 bg-white/90 backdrop-blur-xl sm:-mx-6 lg:-mx-8 dark:border-white/10 dark:bg-stone-950/90" style="padding-top: env(safe-area-inset-top);">
		<div class="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 py-1.5">
			<IconButton ariaLabel="Lecke bezárása" title="Lecke bezárása" size={44} onclick={exitLesson}>
				<ArrowLeft size={21} />
			</IconButton>
			<h1 class="min-w-0 flex-1 truncate text-[17px] font-extrabold tracking-tight text-ink-900 dark:text-white">
				{current.title}
			</h1>
			{#if currentCount > 0}
				<IconButton
					tutorialId="section-quiz"
					ariaLabel="Gyakorlás: {current.title}, {currentCount} kérdés"
					title="Gyakorlás"
					size={44}
					onclick={() => current && openQuiz(`${current.title}: kvíz`, sectionQuestions(current.slug))}
				>
					<Dices size={20} />
				</IconButton>
			{/if}
		</div>
	</div>

	<article data-tutorial="lesson-section" class="mt-4 scroll-mt-20">
		<div class="leardy-md reader-full">
			<LessonContent doc={current.doc} md={current.md} />
		</div>
	</article>
{/if}

{#if related.length > 0}
	<section aria-label="Kártyacsomagok" class="mx-auto mt-6 w-full max-w-xl">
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
{/if}

<div aria-hidden="true" class="h-24"></div>

<div class="fixed inset-x-0 bottom-0 z-40" role="navigation" aria-label="Lecke lapozó">
	<div
		class="border-t border-stone-200 bg-white/95 backdrop-blur-xl dark:border-white/10 dark:bg-stone-950/95"
		style="padding-bottom: max(0.75rem, var(--app-safe-area-bottom));"
	>
		<div class="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 pt-2.5 sm:px-6">
			<button
				type="button"
				onclick={atCover ? exitLesson : goPrev}
				aria-label={atCover ? 'Vissza a tananyagokhoz' : step === 0 ? 'Vissza a borítóra' : 'Előző bekezdés'}
				class="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-4 py-2.5 text-[14px] font-bold text-ink-900 transition hover:bg-stone-50 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:border-white/10 dark:bg-stone-900 dark:text-white dark:hover:bg-white/5"
			>
				<ArrowLeft size={16} aria-hidden="true" />
				Vissza
			</button>
			{#if total > 0}
				<p
					role="status"
					aria-label={atCover ? `Borító, összesen ${total} bekezdés` : `${step + 1}. bekezdés, összesen ${total}`}
					class="min-w-0 flex-1 text-center text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400"
				>
					{atCover ? 0 : step + 1} / {total}
				</p>
				{#if atCover}
					<button
						type="button"
						onclick={goNext}
						aria-label="Tovább az első bekezdésre"
						class="flex items-center gap-1.5 rounded-full bg-ink-900 px-4 py-2.5 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
					>
						Tovább
						<ArrowRight size={16} aria-hidden="true" />
					</button>
				{:else if step + 1 < total}
					<button
						type="button"
						onclick={goNext}
						aria-label="Következő bekezdés"
						class="flex items-center gap-1.5 rounded-full bg-ink-900 px-4 py-2.5 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
					>
						Előre
						<ArrowRight size={16} aria-hidden="true" />
					</button>
				{:else}
					<button
						type="button"
						onclick={goNext}
						aria-label="Befejezés, kilépés a leckéből"
						class="flex items-center gap-1.5 rounded-full bg-ink-900 px-4 py-2.5 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
					>
						Befejezés
						<Check size={16} aria-hidden="true" />
					</button>
				{/if}
			{/if}
		</div>
	</div>
</div>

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
