<script lang="ts">
	import { Check, ChevronDown, ChevronRight, Eye, EyeOff, Plus } from '@lucide/svelte';
	import type { MindmapNode } from '$lib/mindmap/mindmap';
	import MindmapTree from './MindmapTree.svelte';

	interface Props {
		node: MindmapNode;
		depth?: number;
		quizMode?: boolean;
		revealedIds: Set<string>;
		knownIds: Set<string>;
		collapsedIds: Set<string>;
		onToggleCollapse: (id: string) => void;
		onReveal: (id: string) => void;
		onEdit: (node: MindmapNode) => void;
		onQuickAdd: (parentId: string) => void;
	}

	let {
		node,
		depth = 0,
		quizMode = false,
		revealedIds,
		knownIds,
		collapsedIds,
		onToggleCollapse,
		onReveal,
		onEdit,
		onQuickAdd
	}: Props = $props();

	let isRoot = $derived(depth === 0);
	let hasChildren = $derived(node.children.length > 0);
	let collapsed = $derived(collapsedIds.has(node.id));
	let hidden = $derived(quizMode && !isRoot && !revealedIds.has(node.id));
	let known = $derived(knownIds.has(node.id));

	function handleTap() {
		if (hidden) {
			onReveal(node.id);
			return;
		}
		if (!quizMode) onEdit(node);
	}
</script>

<div class={isRoot ? '' : 'relative pl-4 sm:pl-6'}>
	{#if !isRoot}
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-5 left-0 h-px w-3.5 bg-stone-200 sm:w-5 dark:bg-white/10"
		></span>
	{/if}

	<div
		class={[
			'group flex items-center gap-1.5 rounded-2xl border px-2 py-2 transition',
			isRoot
				? 'border-brand-600 bg-brand-600 text-white shadow-sm'
				: hidden
					? 'border-dashed border-stone-300 bg-stone-50 text-stone-500 hover:border-brand-400 dark:border-white/15 dark:bg-white/5 dark:text-stone-400'
					: known && quizMode
						? 'border-emerald-300 bg-emerald-50/70 text-ink-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-white'
						: 'border-stone-200 bg-white text-ink-900 hover:border-brand-300 dark:border-white/10 dark:bg-stone-900 dark:text-white dark:hover:border-white/20'
		]}
	>
		{#if hasChildren}
			<button
				type="button"
				onclick={() => onToggleCollapse(node.id)}
				aria-expanded={!collapsed}
				aria-label={collapsed ? `Kinyitás: ${node.text}` : `Összecsukás: ${node.text}`}
				class={[
					'grid size-8 shrink-0 place-items-center rounded-xl transition',
					isRoot
						? 'text-white/80 hover:bg-white/15'
						: 'text-stone-400 hover:bg-stone-100 hover:text-ink-900 dark:text-stone-500 dark:hover:bg-white/10 dark:hover:text-white'
				]}
			>
				{#if collapsed}
					<ChevronRight size={16} aria-hidden="true" />
				{:else}
					<ChevronDown size={16} aria-hidden="true" />
				{/if}
			</button>
		{:else}
			<span class="w-2 shrink-0" aria-hidden="true"></span>
		{/if}

		<button
			type="button"
			onclick={handleTap}
			class="min-w-0 flex-1 py-0.5 text-left"
		>
			{#if hidden}
				<span class="flex items-center gap-1.5 text-[14px] font-semibold">
					<EyeOff size={14} class="shrink-0 opacity-70" aria-hidden="true" />
					<span>Koppints a felfedéshez</span>
				</span>
			{:else}
				<span
					class={[
						'block break-words [overflow-wrap:anywhere] leading-snug',
						isRoot ? 'font-display text-[17px] font-extrabold tracking-tight' : 'text-[14px] font-bold'
					]}
				>
					{node.text}
				</span>
				{#if node.note}
					<span
						class={[
							'mt-0.5 block line-clamp-2 text-[12px] leading-snug',
							isRoot ? 'text-white/80' : 'text-stone-500 dark:text-stone-400'
						]}
					>
						{node.note}
					</span>
				{/if}
			{/if}
		</button>

		{#if quizMode && !isRoot}
			{#if hidden}
				<span class="grid size-8 shrink-0 place-items-center text-stone-400" aria-hidden="true">
					<Eye size={15} />
				</span>
			{:else if known}
				<span class="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-500 text-white" aria-label="Tudom">
					<Check size={14} strokeWidth={3} aria-hidden="true" />
				</span>
			{/if}
		{:else if !quizMode}
			<button
				type="button"
				onclick={() => onQuickAdd(node.id)}
				aria-label="Alpont hozzáadása: {node.text}"
				title="Alpont hozzáadása"
				class={[
					'grid size-8 shrink-0 place-items-center rounded-xl transition active:scale-95 motion-reduce:transition-none',
					isRoot
						? 'bg-white/15 text-white hover:bg-white/25'
						: 'text-stone-400 hover:bg-stone-100 hover:text-brand-600 dark:text-stone-500 dark:hover:bg-white/10 dark:hover:text-brand-300'
				]}
			>
				<Plus size={16} strokeWidth={2.4} aria-hidden="true" />
			</button>
		{/if}
	</div>

	{#if hasChildren && !collapsed}
		<div class="relative mt-2 ml-3 space-y-2 border-l border-stone-200 sm:ml-4 dark:border-white/10">
			{#each node.children as child (child.id)}
				<MindmapTree
					node={child}
					depth={depth + 1}
					{quizMode}
					{revealedIds}
					{knownIds}
					{collapsedIds}
					{onToggleCollapse}
					{onReveal}
					{onEdit}
					{onQuickAdd}
				/>
			{/each}
		</div>
	{/if}
</div>
