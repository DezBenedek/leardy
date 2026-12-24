<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ArrowLeft, Save, Settings2, Trash2 } from '@lucide/svelte';
	import { mutationFetch } from '$lib/platform/mutation-fetch';
	import { privateFetch } from '$lib/content/offline-api';
	import type { QuizQuestion, Subject } from '$lib/curriculum/curriculum';
	import { invalidate } from '$lib/state/query.svelte';
	import { toast } from '$lib/state/toast.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Drawer from '$lib/components/Drawer.svelte';
	import SubjectPicker from '$lib/components/SubjectPicker.svelte';
	import QuizEditorCore from '$lib/components/quiz/QuizEditorCore.svelte';
	import { createPersonalQuizAdapter } from '$lib/components/quiz/personal-quiz-adapter';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';
	import IconButton from '$lib/ui/IconButton.svelte';
	import Skeleton from '$lib/ui/Skeleton.svelte';

	interface PersonalQuizDetail {
		id: string;
		title: string;
		description: string;
		subjectId: string | null;
		questions: (QuizQuestion & { sort: number })[];
	}

	const id = $derived(page.params.id ?? '');
	let loading = $state(true);
	let loadError = $state(false);
	let quiz = $state<PersonalQuizDetail | null>(null);
	let subjects = $state<Subject[]>([]);
	let count = $state(0);
	let settingsOpen = $state(false);
	let deleteOpen = $state(false);
	let savingMeta = $state(false);

	let dTitle = $state('');
	let dDescription = $state('');
	let dSubjectId = $state('');

	const adapter = $derived(createPersonalQuizAdapter(id));
	const inputCls =
		'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-ink-900 outline-none transition placeholder:text-stone-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 motion-reduce:transition-none dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-stone-500';

	$effect(() => {
		const qid = id;
		if (!qid) return;
		loading = true;
		loadError = false;
		void (async () => {
			try {
				const [qRes, sRes] = await Promise.all([
					privateFetch(`/api/personal-quizzes/${encodeURIComponent(qid)}`),
					fetch('/api/browse')
				]);
				if (!qRes.ok) throw new Error('http');
				const qj = await qRes.json();
				quiz = qj.quiz ?? null;
				if (!quiz) {
					loadError = true;
					return;
				}
				dTitle = quiz.title;
				dDescription = quiz.description ?? '';
				dSubjectId = quiz.subjectId ?? '';
				count = quiz.questions.length;
				if (sRes.ok) {
					const sj = await sRes.json();
					subjects = sj.subjects ?? [];
				}
			} catch {
				loadError = true;
			} finally {
				loading = false;
			}
		})();
	});

	function goBack() {
		void goto(resolve(`/feladataim/kviz/${encodeURIComponent(id)}`));
	}

	async function saveMeta() {
		const title = dTitle.trim();
		if (!title) {
			toast.warning('Hiányzik a cím', 'Add meg a kvíz címét!');
			return;
		}
		if (savingMeta) return;
		savingMeta = true;
		try {
			const res = await mutationFetch(`/api/personal-quizzes/${encodeURIComponent(id)}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title,
					description: dDescription.trim(),
					subjectId: dSubjectId || null
				})
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Nem sikerült menteni.');
			if (quiz) quiz = { ...quiz, title, description: dDescription.trim(), subjectId: dSubjectId || null };
			invalidate('personal-quizzes');
			settingsOpen = false;
			toast.success('Beállítások mentve.');
		} catch (e) {
			toast.error('Hiba történt', e instanceof Error ? e.message : 'Nem sikerült menteni.');
		} finally {
			savingMeta = false;
		}
	}

	async function confirmDelete() {
		try {
			const res = await mutationFetch(`/api/personal-quizzes/${encodeURIComponent(id)}`, {
				method: 'DELETE'
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Nem sikerült törölni.');
			invalidate('personal-quizzes');
			invalidate('collections');
			toast.success('Kvíz törölve.');
			void goto(resolve('/kartyak'));
		} catch (e) {
			toast.error('Nem sikerült törölni', e instanceof Error ? e.message : 'Hiba történt.');
		} finally {
			deleteOpen = false;
		}
	}
</script>

<svelte:head>
	<title>{quiz ? `${quiz.title} szerkesztése` : 'Kvíz szerkesztése'} | Leardy</title>
</svelte:head>

{#if loading}
	<div role="status" aria-label="Betöltés" class="grid gap-3">
		<Skeleton cls="h-9 w-2/3 rounded-lg" />
		<Skeleton cls="h-20 rounded-2xl" />
		<Skeleton cls="h-20 rounded-2xl" />
		<span class="sr-only">Betöltés…</span>
	</div>
{:else if loadError || !quiz}
	<EmptyState title="Nem található" description="Ezt a kvízt törölték, vagy nincs hozzáférésed." />
	<div class="mt-4 flex justify-center">
		<Button href="/kartyak">Vissza a Feladataimhoz</Button>
	</div>
{:else}
	<QuizEditorCore
		{adapter}
		sections={[]}
		initialQuizzes={[
			{
				id: quiz.id,
				title: quiz.title,
				section_slug: '',
				sort: 0,
				questions: quiz.questions.map((q) => ({
					id: q.id,
					quiz_id: quiz!.id,
					question_text: q.question_text,
					imageUrl: q.imageUrl,
					settings: q.settings,
					type: q.type,
					options: q.options,
					pairs: q.pairs,
					correct_answer: q.correct_answer,
					sectionSlug: q.sectionSlug ?? '',
					sort: q.sort ?? 0
				}))
			}
		]}
		onCountChange={(total) => {
			count = total;
			invalidate('personal-quizzes');
		}}
	>
		{#snippet header(actions)}
			<div class="mb-4 flex items-center gap-2">
				<IconButton ariaLabel="Vissza a kvízhez" size={44} onclick={goBack}>
					<ArrowLeft size={21} />
				</IconButton>
				<div class="min-w-0 flex-1">
					<h1 class="font-display truncate text-[21px] leading-tight font-extrabold tracking-tight text-ink-900 dark:text-white">
						{quiz?.title}
					</h1>
					<p class="truncate text-[13px] font-medium text-stone-500 dark:text-stone-400">
						{count} kérdés
					</p>
				</div>
				{@render actions()}
				<IconButton ariaLabel="Kvíz beállításai" size={44} onclick={() => (settingsOpen = true)}>
					<Settings2 size={20} />
				</IconButton>
			</div>
		{/snippet}
	</QuizEditorCore>
{/if}

<Drawer open={settingsOpen} label="Kvíz beállításai" title="Beállítások" onClose={() => (settingsOpen = false)}>
	<div class="mt-2 space-y-3">
		<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="pquiz-title">
			Cím
			<input id="pquiz-title" bind:value={dTitle} maxlength={80} class="mt-1.5 {inputCls}" />
		</label>
		<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="pquiz-desc">
			Leírás <span class="font-normal text-stone-400">(nem kötelező)</span>
			<textarea id="pquiz-desc" bind:value={dDescription} maxlength={500} rows={3} class="mt-1.5 {inputCls} resize-none"></textarea>
		</label>
		<SubjectPicker {subjects} bind:value={dSubjectId} placeholder="Nincs kiválasztva" />
		<Button block size="lg" disabled={savingMeta} onclick={() => void saveMeta()}>
			<Save size={17} /> {savingMeta ? 'Mentés…' : 'Mentés'}
		</Button>
		<div class="border-t border-stone-200 pt-4 dark:border-white/10">
			<Button variant="outline" block onclick={() => (deleteOpen = true)}>
				<Trash2 size={16} /> Kvíz törlése
			</Button>
		</div>
	</div>
</Drawer>

<ConfirmDialog
	open={deleteOpen}
	title="Törlöd a kvízt?"
	description="A kvíz és az összes kérdése véglegesen törlődik."
	confirmLabel="Kvíz törlése"
	onConfirm={() => void confirmDelete()}
	onClose={() => (deleteOpen = false)}
/>
