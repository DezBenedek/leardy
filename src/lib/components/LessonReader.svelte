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
	import { ArrowLeft, Check, ChevronRight, Dices, Layers } from '@lucide/svelte';
	import QuizModal from '$lib/components/QuizModal.svelte';
	import QuizRunner from '$lib/components/QuizRunner.svelte';
	import type { LessonPage, Package, QuizQuestion } from '$lib/curriculum/curriculum';
	import { markLessonOpened } from '$lib/curriculum/lesson-history';
	import IconButton from '$lib/ui/IconButton.svelte';
	import { lessonSections } from '$lib/curriculum/lesson-content';
	import LessonContent from './lesson/LessonContent.svelte';
	import InlineSectionQuiz from './lesson/InlineSectionQuiz.svelte';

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

	/** Összes inline ellenőrző blokk azonosítója a teljes lecke-haladás követéséhez. */
	let quizBlockIds = $derived.by(() => {
		const ids: string[] = [];
		for (const s of sections) {
			if (sectionQuestions(s.slug).length > 0) ids.push(s.slug);
		}
		if (unassignedQuestions.length > 0) ids.push('__unassigned__');
		return ids;
	});

	let blockResults = $state<Record<string, { score: number; total: number }>>({});
	let autoReported = $state(false);
	let lastLessonId = '';

	$effect(() => {
		const id = lessonPage.lesson.id;
		if (id !== lastLessonId) {
			lastLessonId = id;
			blockResults = {};
			autoReported = false;
		}
	});

	let completedBlocks = $derived(quizBlockIds.filter((id) => blockResults[id] !== undefined).length);

	/* Horgonyra ugrás megnyitáskor (#bekezdes vagy offline ?section=). */
	let scrolledFor = '';
	$effect(() => {
		if (!browser) return;
		const id = lessonPage.lesson.id;
		let hash = '';
		try {
			hash = decodeURIComponent(page.url.hash.slice(1) || (offline ? page.url.searchParams.get('section') ?? '' : ''));
		} catch {
			/* Hibás horgony. */
		}
		const key = `${id}#${hash}`;
		if (!hash || scrolledFor === key) return;
		scrolledFor = key;
		const frame = requestAnimationFrame(() => {
			document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		});
		return () => cancelAnimationFrame(frame);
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
		prepare() {},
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

	function onBlockComplete(blockId: string, score: number, total: number) {
		blockResults = { ...blockResults, [blockId]: { score, total } };
		if (autoReported || quizBlockIds.length === 0) return;
		const allDone = quizBlockIds.every((id) => blockResults[id] !== undefined);
		if (allDone) {
			autoReported = true;
			const sumScore = quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.score ?? 0), 0);
			const sumTotal = quizBlockIds.reduce((acc, id) => acc + (blockResults[id]?.total ?? 0), 0);
			if (sumTotal > 0) void reportProgress(sumScore, sumTotal);
		}
	}

	function jumpTo(slug: string) {
		document.getElementById(slug)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
	class="sticky top-0 z-30 -mx-4 border-b border-stone-200/70 bg-white/90 backdrop-blur-xl sm:-mx-6 lg:-mx-8 dark:border-white/10 dark:bg-stone-950/90"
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
				{lessonPage.material.title}{#if quizBlockIds.length > 0} · {completedBlocks}/{quizBlockIds.length} ellenőrzés kész{:else if sections.length > 0} · {sections.length} bekezdés{/if}
			</p>
		</div>
		{#if allQuestions.length > 0}
			<IconButton
				tutorialId="lesson-quiz"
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

{#if sections.length >= 2}
	<nav aria-label="Tartalomjegyzék" class="-mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
		{#each sections as section, i (section.slug)}
			{@const done = blockResults[section.slug] !== undefined}
			<button
				type="button"
				onclick={() => jumpTo(section.slug)}
				class={[
					'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-bold transition active:scale-[0.98]',
					done
						? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
						: 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-ink-900 dark:border-white/10 dark:bg-stone-900 dark:text-stone-300 dark:hover:border-white/20 dark:hover:text-white'
				]}
			>
				{#if done}
					<Check size={13} strokeWidth={3} aria-hidden="true" />
				{:else}
					<span class="text-stone-400 tabular-nums dark:text-stone-500">{i + 1}.</span>
				{/if}
				<span class="max-w-[180px] truncate">{section.title}</span>
			</button>
		{/each}
	</nav>
{/if}

<div class="mt-5 space-y-10">
	{#each sections as section, index (section.slug)}
		{@const secQuestions = sectionQuestions(section.slug)}
		<section
			id={section.slug}
			data-tutorial={index === 0 ? 'lesson-section' : undefined}
			class="scroll-mt-20"
		>
			<div class="mb-3 flex items-center gap-2.5">
				<span
					class="grid size-7 shrink-0 place-items-center rounded-xl bg-brand-50 text-[12px] font-extrabold text-brand-600 tabular-nums dark:bg-brand-500/20 dark:text-brand-300"
					aria-hidden="true"
				>
					{index + 1}
				</span>
				<h2 class="font-display min-w-0 flex-1 text-[21px] leading-snug font-extrabold tracking-tight text-ink-900 sm:text-[23px] dark:text-white">
					{section.title}
				</h2>
			</div>

			<div class="leardy-md reader-full">
				<LessonContent doc={section.doc} md={section.md} />
			</div>

			{#if secQuestions.length > 0}
				<InlineSectionQuiz
					questions={secQuestions}
					sectionTitle={section.title}
					tutorialId={index === 0 ? 'section-quiz' : undefined}
					onComplete={(score, total) => onBlockComplete(section.slug, score, total)}
				/>
			{/if}
		</section>
	{/each}

	{#if unassignedQuestions.length > 0}
		<section class="scroll-mt-20">
			<InlineSectionQuiz
				questions={unassignedQuestions}
				sectionTitle="További kérdések"
				onComplete={(score, total) => onBlockComplete('__unassigned__', score, total)}
			/>
		</section>
	{/if}
</div>

{#if allQuestions.length > 0}
	<section
		aria-label="Teljes lecke gyakorlása"
		class="mt-10 rounded-3xl border border-stone-200 bg-white p-5 dark:border-white/10 dark:bg-stone-900"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div class="min-w-0">
				<h2 class="font-display text-[17px] font-extrabold tracking-tight text-ink-900 dark:text-white">
					Teljes lecke kvíz
				</h2>
				<p class="mt-0.5 text-[13px] font-medium text-stone-500 dark:text-stone-400">
					Mind a(z) {allQuestions.length} kérdés vegyesen, egy menetben.
				</p>
			</div>
			<button
				type="button"
				onclick={() => openQuiz('Teljes lecke kvíz', allQuestions)}
				class="flex items-center justify-center gap-2 rounded-2xl bg-ink-900 px-5 py-3 text-[14px] font-bold text-white transition hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 dark:bg-white dark:text-ink-900"
			>
				<Dices size={18} aria-hidden="true" />
				Gyakorlás
			</button>
		</div>
	</section>
{/if}

{#if related.length > 0}
	<section aria-label="Kártyacsomagok" class="mt-8">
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
