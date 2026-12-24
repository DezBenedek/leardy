<script lang="ts">
	import { createBackNavigation } from '$lib/platform/back-navigation';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { ArrowLeft, ArrowLeftRight, ChevronRight, EllipsisVertical, Layers, ListChecks } from '@lucide/svelte';
	import PracticeModeSheet from '$lib/components/PracticeModeSheet.svelte';
	import MultiModePractice from '$lib/components/word-practice/MultiModePractice.svelte';
	import Drawer from '$lib/components/Drawer.svelte';
	import type { Package } from '$lib/curriculum/curriculum';
	import { loadDeckOpened } from '$lib/deck/deck-history';
	import {
		loadPracticeMode,
		practiceModeLabel,
		savePracticeMode,
		speechLangForSubject,
		type PracticeModeId
	} from '$lib/deck/practice-modes';
	import { Query } from '$lib/state/query.svelte';
	import { summarizeSM2, todayDay } from '$lib/deck/sm2';
	import { CardReviewSession } from '$lib/deck/card-review.svelte';
	import ActionMenu from '$lib/ui/ActionMenu.svelte';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';
	import IconButton from '$lib/ui/IconButton.svelte';
	import Skeleton from '$lib/ui/Skeleton.svelte';

	/* Nyelvi összesített SM-2 gyakorlás: a könyvtár összes csomagja egy tantárgyból.
	   Nyugodt sorrend: egy csomag kártyái együtt jönnek, csomagon belül
	   esedékes, új, végül jövőbeli. A legutóbb megnyitott csomagok vannak elöl. */

	interface Mark {
		known: number;
		seen: number;
		repetitions?: number;
		ease?: number;
		intervalDays?: number;
		dueDay?: number;
	}

	interface WordsData {
		packages: Package[];
		progress: Record<string, Mark>;
		today: number;
	}

	const subjectId = $derived(page.params.subjectId ?? '');
	const wordsQ = new Query<WordsData>();
	const TTL = 5 * 60_000;
	const STALE = 15 * 60_000;

	$effect(() => {
		wordsQ.load(
			subjectId ? `subject-words:${subjectId}` : null,
			async () => {
				const res = await fetch(`/api/subject-words?subject=${encodeURIComponent(subjectId)}`);
				if (!res.ok) throw new Error('load failed');
				return res.json();
			},
			TTL,
			STALE
		);
	});

	let packages = $derived(wordsQ.data?.packages ?? []);
	let reviews = $derived.by(() => {
		void subjectId;
		return new CardReviewSession();
	});
	let progress = $derived(reviews.merge(wordsQ.data?.progress ?? {}));

	beforeNavigate(() => { void reviews.flush(); });

	// Szógyakorlás: alapból a definíció van elől, a kifejezés hátul.
	let swapped = $state(true);
	let practiceMode = $state<PracticeModeId>(loadPracticeMode());
	let modeSheetOpen = $state(false);
	let packsOpen = $state(false);

	function selectPracticeMode(mode: PracticeModeId) {
		practiceMode = mode;
		savePracticeMode(mode);
	}

	let questions = $derived([...new Map(packages.flatMap((p) => p.questions).map((q) => [q.id, q])).values()]);
	let cardToPack = $derived.by(() => {
		const m: Record<string, string> = {};
		for (const p of packages) for (const q of p.questions) m[q.id] = p.quizId;
		return m;
	});
	let recentPackIds = $derived.by(() => {
		try {
			const opened = loadDeckOpened();
			return Object.entries(opened)
				.sort((a, b) => b[1] - a[1])
				.slice(0, 3)
				.map(([k]) => k);
		} catch {
			return [];
		}
	});
	let subjectTitle = $derived(packages[0]?.subjectTitle?.trim() || 'Szavak');
	let total = $derived(questions.length);
	let dueCount = $derived(total > 0 ? summarizeSM2(questions, progress, todayDay()).due : 0);

	const returnToList = createBackNavigation(() => resolve('/'));

	function goBack() {
		// Félúton visszalépéskor az addigi válaszok mentődnek.
		void reviews.flush();
		returnToList();
	}
</script>

<svelte:window onpagehide={() => void reviews.flush()} />

{#snippet saveStatus()}
	{#if reviews.error}
		<div role="alert" class="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-red-600 dark:text-red-400">
			<span>Az eredményeket még nem sikerült menteni.</span>
			<Button size="sm" variant="outline" onclick={() => void reviews.flush()}>Újrapróbálás</Button>
		</div>
	{/if}
{/snippet}

<svelte:head>
	<title>{subjectTitle} szavak | Leardy</title>
</svelte:head>

<div class="flex items-center gap-2">
	<IconButton ariaLabel="Vissza" size={44} onclick={goBack}>
		<ArrowLeft size={21} />
	</IconButton>
	<div class="min-w-0 flex-1">
		<h1 class="font-display truncate text-[22px] leading-tight font-extrabold tracking-tight text-ink-900 dark:text-white">
			{subjectTitle} szavak
		</h1>
		<p class="truncate text-[13px] font-medium text-stone-500 dark:text-stone-400">
			{dueCount > 0 ? `${dueCount} esedékes` : `${total} szó`} · Mód: {practiceModeLabel(practiceMode)}
		</p>
	</div>
	<ActionMenu
		compact
		floating
		align="end"
		triggerIcon={EllipsisVertical}
		label="Gyakorlás műveletei"
		actions={[
			{ id: 'mode', label: `Mód: ${practiceModeLabel(practiceMode)}`, icon: ListChecks, onclick: () => (modeSheetOpen = true) },
			{ id: 'swap', label: 'Előlap és hátlap cseréje', icon: ArrowLeftRight, active: swapped, onclick: () => (swapped = !swapped) },
			{ id: 'packs', label: `Ebből gyakorolsz (${packages.length})`, icon: Layers, disabled: packages.length === 0, onclick: () => (packsOpen = true) }
		]}
	/>
</div>

{#if wordsQ.loading}
	<div role="status" aria-label="Betöltés" class="mt-4 grid gap-2.5">
		<Skeleton cls="h-24 rounded-[20px]" />
		<Skeleton cls="h-72 rounded-[24px]" />
		<span class="sr-only">Betöltés…</span>
	</div>
{:else if wordsQ.error}
	<div class="mt-4">
		<EmptyState title="Nem sikerült betölteni" description="Próbáld újra később." />
		<div class="mt-4 flex justify-center">
			<Button href="/">Vissza a főoldalra</Button>
		</div>
	</div>
{:else if total === 0}
	<div class="mt-4">
		<EmptyState
			title="Még nincsenek mentett szavaid"
			description="Ments egy szókártyacsomagot a könyvtáradba, és itt gyakorolhatod a szavait."
		/>
		<div class="mt-4 flex justify-center gap-2">
			<Button href="/kartyak/felfedezes">Felfedezés</Button>
			<Button variant="outline" href="/kartyak">Könyvtár</Button>
		</div>
	</div>
{:else}
	<div class="mt-3">
		{#key `${subjectId}:${practiceMode}`}
			<MultiModePractice
				mode={practiceMode}
				questions={questions}
				progress={progress}
				swapped={swapped}
				embedded
				recentPackIds={recentPackIds}
				cardToPack={cardToPack}
				packOrder={packages.map((p) => p.quizId)}
				speechLang={speechLangForSubject(subjectTitle, subjectId)}
				onMark={(idQ, known) => reviews.mark(idQ, known, progress[idQ])}
				onUndo={(idQ, prev) => reviews.undo(idQ, prev)}
				onDone={() => void reviews.flush()}
			/>
		{/key}
	</div>

	{@render saveStatus()}

	<PracticeModeSheet
		open={modeSheetOpen}
		selected={practiceMode}
		onSelect={selectPracticeMode}
		onClose={() => (modeSheetOpen = false)}
	/>

	<Drawer open={packsOpen} label="Ebből gyakorolsz" title="Ebből gyakorolsz" onClose={() => (packsOpen = false)}>
		<div class="grid gap-2 pb-2">
			{#each packages as p (p.quizId)}
				<a
					href={resolve('/kartyak/[id]', { id: p.quizId })}
					class="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 transition hover:border-brand-300 active:scale-[0.99] dark:border-white/10 dark:bg-stone-900"
				>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[14px] font-extrabold text-ink-900 dark:text-white">{p.title}</span>
						<span class="block truncate text-[12px] font-medium text-stone-500 dark:text-stone-400">
							{p.questionCount} szó
						</span>
					</span>
					<ChevronRight size={18} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
				</a>
			{/each}
		</div>
	</Drawer>
{/if}
