<script lang="ts">
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import type { SM2Mark } from '$lib/deck/sm2';
	import type { PracticeModeId } from '$lib/deck/practice-modes';
	import WordPractice from '../WordPractice.svelte';
	import WordChoicePractice from './WordChoicePractice.svelte';
	import WordTypePractice from './WordTypePractice.svelte';
	import WordMatchPractice from './WordMatchPractice.svelte';

	interface Props {
		mode: PracticeModeId;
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
		onUndo?: (id: string, previous: Partial<SM2Mark> | undefined) => void;
		onDone?: (score: number, total: number) => void;
	}

	let {
		mode,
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
		onUndo,
		onDone
	}: Props = $props();
</script>

{#if mode === 'choice'}
	<WordChoicePractice
		{questions}
		{progress}
		{swapped}
		{recentPackIds}
		{cardToPack}
		{packOrder}
		{includeAll}
		{embedded}
		{speechLang}
		{onMark}
		{onDone}
	/>
{:else if mode === 'type'}
	<WordTypePractice
		{questions}
		{progress}
		{swapped}
		{recentPackIds}
		{cardToPack}
		{packOrder}
		{includeAll}
		{embedded}
		{speechLang}
		{onMark}
		{onDone}
	/>
{:else if mode === 'match'}
	<WordMatchPractice
		{questions}
		{progress}
		{swapped}
		{recentPackIds}
		{cardToPack}
		{packOrder}
		{includeAll}
		{embedded}
		{onMark}
		{onDone}
	/>
{:else}
	<WordPractice
		{questions}
		{progress}
		{swapped}
		{recentPackIds}
		{cardToPack}
		{packOrder}
		{includeAll}
		{embedded}
		{speechLang}
		{onMark}
		{onUndo}
		{onDone}
	/>
{/if}
