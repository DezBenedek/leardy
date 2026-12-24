<script lang="ts">
	import { ChevronRight, Layers, ListChecks, Network } from '@lucide/svelte';
	import type { FeladatItem, FeladatKind } from './library-items';
	import EmptyState from '$lib/ui/EmptyState.svelte';
	import Skeleton from '$lib/ui/Skeleton.svelte';

	interface Props {
		loading: boolean;
		libraryEmpty: boolean;
		collectionFilterActive?: boolean;
		collectionTitle?: string;
		visible: FeladatItem[];
		onNavigate: () => void;
	}

	let {
		loading,
		libraryEmpty,
		collectionFilterActive = false,
		collectionTitle = '',
		visible,
		onNavigate
	}: Props = $props();

	const kindIcon: Record<FeladatKind, typeof Layers> = {
		cards: Layers,
		quiz: ListChecks,
		mindmap: Network
	};
</script>

<div data-tutorial="cards-overview" class="mt-4">
	{#if loading}
		<div role="status" aria-label="Betöltés" class="grid gap-2">
			{#each [0, 1, 2, 3] as i (i)}
				<div class="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-white/10 dark:bg-stone-900">
					<Skeleton cls="size-9 shrink-0 rounded-xl" />
					<div class="min-w-0 flex-1 space-y-1.5">
						<Skeleton cls="h-4 w-3/4 rounded-md" />
						<Skeleton cls="h-3 w-1/2 rounded-md" />
					</div>
					<Skeleton cls="size-4 shrink-0 rounded-full" />
				</div>
			{/each}
			<span class="sr-only">Betöltés…</span>
		</div>
	{:else if libraryEmpty}
		<EmptyState
			title="Üres a Feladataim lista"
			description="A + gombbal kártyacsomagot, kvízt vagy gondolattérképet is létrehozhatsz."
		/>
	{:else if visible.length === 0}
		<EmptyState
			title={collectionFilterActive ? 'Üres gyűjtemény' : 'Nincs találat'}
			description={collectionFilterActive
				? 'Ebben a gyűjteményben még nincs elem.'
				: 'Próbálj másik keresést, vagy állíts a szűrőkön.'}
		/>
	{:else}
		{#if collectionTitle}
			<p class="mb-2 px-0.5 text-[12px] font-bold text-stone-400 dark:text-stone-500">
				{collectionTitle}
			</p>
		{/if}
		<div class="grid gap-2">
			{#each visible as item (item.key)}
				{@const Icon = kindIcon[item.kind]}
				<a
					href={item.href}
					onclick={onNavigate}
					class="group flex items-center gap-3 overflow-hidden rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 transition hover:border-brand-300 hover:shadow-sm active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 dark:border-white/10 dark:bg-stone-900 dark:hover:border-white/20"
				>
					<span class="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300" aria-hidden="true">
						<Icon size={18} />
					</span>
					<span class="min-w-0 flex-1">
						<span class="font-display block line-clamp-2 text-[15px] leading-snug font-extrabold text-ink-900 dark:text-white">
							{item.title}
						</span>
						<span class="mt-0.5 block truncate text-[12px] font-medium text-stone-500 dark:text-stone-400">
							{item.meta}
						</span>
					</span>
					<ChevronRight size={17} class="shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500 motion-reduce:transition-none dark:text-stone-600" aria-hidden="true" />
				</a>
			{/each}
		</div>
	{/if}
</div>
