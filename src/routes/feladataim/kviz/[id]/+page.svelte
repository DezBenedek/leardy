<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ArrowLeft, Pencil, Play } from '@lucide/svelte';
	import { privateFetch } from '$lib/content/offline-api';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import { typeComponents } from '$lib/question-types/components';
	import { questionTypeTitle } from '$lib/quiz/quiz-editor';
	import QuizModal from '$lib/components/QuizModal.svelte';
	import QuizRunner from '$lib/components/QuizRunner.svelte';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';
	import IconButton from '$lib/ui/IconButton.svelte';
	import Skeleton from '$lib/ui/Skeleton.svelte';

	interface PersonalQuizDetail {
		id: string;
		title: string;
		description: string;
		subjectId: string | null;
		subjectTitle: string;
		questions: (QuizQuestion & { sort: number })[];
	}

	const id = $derived(page.params.id ?? '');
	let loading = $state(true);
	let loadError = $state(false);
	let quiz = $state<PersonalQuizDetail | null>(null);
	let playOpen = $state(false);
	let runSession = $state(0);

	$effect(() => {
		const qid = id;
		if (!qid) return;
		loading = true;
		loadError = false;
		void (async () => {
			try {
				const res = await privateFetch(`/api/personal-quizzes/${encodeURIComponent(qid)}`);
				if (!res.ok) throw new Error('http');
				const j = await res.json();
				quiz = j.quiz ?? null;
				if (!quiz) loadError = true;
			} catch {
				loadError = true;
				quiz = null;
			} finally {
				loading = false;
			}
		})();
	});

	let total = $derived(quiz?.questions.length ?? 0);

	function goBack() {
		void goto(resolve('/kartyak'));
	}

	function goEdit() {
		void goto(resolve(`/feladataim/kviz/${encodeURIComponent(id)}/edit`));
	}

	function startQuiz() {
		runSession += 1;
		playOpen = true;
	}
</script>

<svelte:head>
	<title>{quiz ? `${quiz.title}: Kvíz` : 'Saját kvíz'} | Leardy</title>
</svelte:head>

{#if loading}
	<div role="status" aria-label="Betöltés" class="grid gap-3">
		<Skeleton cls="h-9 w-2/3 rounded-lg" />
		<Skeleton cls="h-28 rounded-[20px]" />
		<Skeleton cls="h-14 rounded-2xl" />
		<span class="sr-only">Betöltés…</span>
	</div>
{:else if loadError || !quiz}
	<EmptyState title="Nem található" description="Ezt a kvízt törölték, vagy nincs hozzáférésed." />
	<div class="mt-4 flex justify-center">
		<Button href="/kartyak">Vissza a Feladataimhoz</Button>
	</div>
{:else}
	<div class="flex items-center gap-2">
		<IconButton ariaLabel="Vissza a Feladataimhoz" size={44} onclick={goBack}>
			<ArrowLeft size={21} />
		</IconButton>
		<div class="min-w-0 flex-1">
			<h1 class="font-display truncate text-[22px] leading-tight font-extrabold tracking-tight text-ink-900 dark:text-white">
				{quiz.title}
			</h1>
			<p class="truncate text-[13px] font-medium text-stone-500 dark:text-stone-400">
				Kvíz{#if quiz.subjectTitle} · {quiz.subjectTitle}{/if} · {total} kérdés
			</p>
		</div>
		<IconButton ariaLabel="Kvíz szerkesztése" size={44} onclick={goEdit}>
			<Pencil size={20} />
		</IconButton>
	</div>

	{#if quiz.description.trim()}
		<p class="mt-3 px-1 text-[13px] leading-relaxed text-stone-500 dark:text-stone-400">
			{quiz.description.trim()}
		</p>
	{/if}

	{#if total > 0}
		<section class="mt-4 rounded-[20px] border border-stone-200 bg-white p-4 dark:border-white/10 dark:bg-stone-900">
			<div class="flex items-baseline justify-between gap-2">
				<p class="text-[14px] font-bold text-ink-900 dark:text-white">Kész a gyakorlásra</p>
				<p class="text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400">{total} kérdés</p>
			</div>
			<div class="mt-3">
				<Button block size="lg" onclick={startQuiz}>
					<Play size={18} /> Kvíz indítása
				</Button>
			</div>
		</section>

		<div class="mt-4 divide-y divide-stone-100 overflow-hidden rounded-[20px] border border-stone-200 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-stone-900">
			{#each quiz.questions as q, index (q.id)}
				{@const Icon = typeComponents(q.type).icon}
				<div class="flex items-center gap-3 px-3.5 py-2.5">
					<span class="w-5 shrink-0 text-center text-xs font-bold text-stone-400 tabular-nums">{index + 1}</span>
					<div class="min-w-0 flex-1">
						<p class="line-clamp-2 text-[14px] font-bold break-words text-ink-900 dark:text-white">
							{q.question_text}
						</p>
						<p class="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
							<Icon size={12} class="shrink-0" aria-hidden="true" />
							<span>{questionTypeTitle(q.type)}</span>
						</p>
					</div>
				</div>
			{/each}
		</div>
	{:else}
		<div class="mt-4">
			<EmptyState
				title="Még nincs kérdés"
				description="Adj hozzá kérdéseket a szerkesztőben (mind a 7 kérdéstípus elérhető)."
			/>
			<div class="mt-4">
				<Button block size="lg" onclick={goEdit}>
					<Pencil size={17} /> Kérdések hozzáadása
				</Button>
			</div>
		</div>
	{/if}
{/if}

<QuizModal open={playOpen} label={quiz?.title ?? 'Kvíz'} title={quiz?.title} onClose={() => (playOpen = false)}>
	{#if quiz && playOpen}
		{#key runSession}
			<QuizRunner
				questions={quiz.questions}
				title={quiz.title}
				onExit={() => (playOpen = false)}
			/>
		{/key}
	{/if}
</QuizModal>
