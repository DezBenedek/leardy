<script lang="ts">
	import { Check, EyeOff, Minus, Plus, RotateCcw } from '@lucide/svelte';
	import type { MindmapNode } from '$lib/mindmap/mindmap';

	interface Props {
		root: MindmapNode;
		quizMode?: boolean;
		revealedIds: Set<string>;
		knownIds: Set<string>;
		onReveal: (id: string) => void;
		onEdit: (node: MindmapNode) => void;
		onQuickAdd: (parentId: string) => void;
	}

	let {
		root,
		quizMode = false,
		revealedIds,
		knownIds,
		onReveal,
		onEdit,
		onQuickAdd
	}: Props = $props();

	let zoom = $state(1);

	const NODE_W = 196;
	const NODE_H = 54;
	const COL_GAP = 64;
	const ROW_GAP = 16;
	const PAD = 28;

	interface LayoutNode {
		node: MindmapNode;
		depth: number;
		x: number;
		y: number;
	}

	interface LayoutEdge {
		x1: number;
		y1: number;
		x2: number;
		y2: number;
		key: string;
	}

	let layout = $derived.by(() => {
		const nodes: LayoutNode[] = [];
		const edges: LayoutEdge[] = [];
		let maxDepth = 0;

		function measure(n: MindmapNode): number {
			if (n.children.length === 0) return NODE_H;
			let sum = 0;
			n.children.forEach((c, i) => {
				sum += measure(c);
				if (i > 0) sum += ROW_GAP;
			});
			return Math.max(NODE_H, sum);
		}

		function place(n: MindmapNode, depth: number, topY: number): number {
			if (depth > maxDepth) maxDepth = depth;
			const height = measure(n);
			const x = PAD + depth * (NODE_W + COL_GAP);
			const y = topY + (height - NODE_H) / 2;
			nodes.push({ node: n, depth, x, y });

			let cursor = topY;
			if (n.children.length > 0) {
				let childrenTotal = 0;
				const heights = n.children.map((c) => measure(c));
				heights.forEach((h, i) => {
					childrenTotal += h;
					if (i > 0) childrenTotal += ROW_GAP;
				});
				if (childrenTotal < height) cursor += (height - childrenTotal) / 2;
				n.children.forEach((child, idx) => {
					const cy = place(child, depth + 1, cursor);
					edges.push({
						key: `${n.id}->${child.id}`,
						x1: x + NODE_W,
						y1: y + NODE_H / 2,
						x2: PAD + (depth + 1) * (NODE_W + COL_GAP),
						y2: cy + NODE_H / 2
					});
					cursor += heights[idx] + ROW_GAP;
				});
			}
			return y;
		}

		const totalH = measure(root);
		place(root, 0, PAD);
		const width = PAD * 2 + (maxDepth + 1) * NODE_W + maxDepth * COL_GAP;
		const height = PAD * 2 + totalH;
		return { nodes, edges, width, height };
	});

	function edgePath(e: LayoutEdge): string {
		const mx = (e.x1 + e.x2) / 2;
		return `M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}`;
	}

	function setZoom(next: number) {
		zoom = Math.round(Math.max(0.55, Math.min(1.5, next)) * 100) / 100;
	}
</script>

<div class="relative overflow-hidden rounded-[22px] border border-stone-200 bg-stone-50/70 dark:border-white/10 dark:bg-stone-950/60">
	<div class="flex items-center justify-between border-b border-stone-200/80 bg-white/80 px-3 py-1.5 backdrop-blur-sm dark:border-white/10 dark:bg-stone-900/80">
		<span class="text-[11px] font-bold tracking-wider text-stone-400 uppercase dark:text-stone-500">
			Gondolattérkép
		</span>
		<div class="flex items-center gap-1">
			<button
				type="button"
				onclick={() => setZoom(zoom - 0.15)}
				aria-label="Kicsinyítés"
				class="grid size-8 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-ink-900 dark:text-stone-400 dark:hover:bg-white/10 dark:hover:text-white"
			>
				<Minus size={15} aria-hidden="true" />
			</button>
			<span class="min-w-[42px] text-center text-[11px] font-bold text-stone-500 tabular-nums dark:text-stone-400">
				{Math.round(zoom * 100)}%
			</span>
			<button
				type="button"
				onclick={() => setZoom(zoom + 0.15)}
				aria-label="Nagyítás"
				class="grid size-8 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-ink-900 dark:text-stone-400 dark:hover:bg-white/10 dark:hover:text-white"
			>
				<Plus size={15} aria-hidden="true" />
			</button>
			<button
				type="button"
				onclick={() => setZoom(1)}
				aria-label="Alapértelmezett nagyítás"
				class="grid size-8 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-ink-900 dark:text-stone-400 dark:hover:bg-white/10 dark:hover:text-white"
			>
				<RotateCcw size={14} aria-hidden="true" />
			</button>
		</div>
	</div>

	<div class="max-h-[65vh] overflow-auto">
		<div
			class="relative origin-top-left transition-transform duration-150 motion-reduce:transition-none"
			style:width={`${layout.width}px`}
			style:height={`${layout.height}px`}
			style:transform={`scale(${zoom})`}
			style:margin-bottom={`${(zoom - 1) * layout.height}px`}
			style:margin-right={`${(zoom - 1) * layout.width}px`}
		>
			<svg
				width={layout.width}
				height={layout.height}
				class="pointer-events-none absolute inset-0"
				aria-hidden="true"
			>
				{#each layout.edges as e (e.key)}
					<path
						d={edgePath(e)}
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						class="text-stone-300 dark:text-white/20"
					/>
				{/each}
			</svg>

			{#each layout.nodes as item (item.node.id)}
				{@const isRoot = item.depth === 0}
				{@const hidden = quizMode && !isRoot && !revealedIds.has(item.node.id)}
				{@const known = knownIds.has(item.node.id)}
				<div
					class={[
						'absolute flex items-center gap-1 rounded-2xl border px-2.5 shadow-sm transition',
						isRoot
							? 'border-brand-600 bg-brand-600 text-white'
							: hidden
								? 'border-dashed border-stone-300 bg-white text-stone-400 hover:border-brand-400 dark:border-white/20 dark:bg-stone-900 dark:text-stone-500'
								: known && quizMode
									? 'border-emerald-300 bg-emerald-50 text-ink-900 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-white'
									: 'border-stone-200 bg-white text-ink-900 hover:border-brand-300 dark:border-white/15 dark:bg-stone-900 dark:text-white'
					]}
					style:left={`${item.x}px`}
					style:top={`${item.y}px`}
					style:width={`${NODE_W}px`}
					style:height={`${NODE_H}px`}
				>
					<button
						type="button"
						onclick={() => (hidden ? onReveal(item.node.id) : !quizMode ? onEdit(item.node) : undefined)}
						class="min-w-0 flex-1 text-left"
					>
						{#if hidden}
							<span class="flex items-center gap-1.5 text-[12px] font-semibold">
								<EyeOff size={13} aria-hidden="true" />
								<span>Felfedés</span>
							</span>
						{:else}
							<span class="line-clamp-2 block text-[13px] leading-tight font-bold break-words">
								{item.node.text}
							</span>
						{/if}
					</button>
					{#if quizMode && !isRoot && !hidden && known}
						<span class="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-500 text-white" aria-hidden="true">
							<Check size={12} strokeWidth={3} />
						</span>
					{:else if !quizMode}
						<button
							type="button"
							onclick={() => onQuickAdd(item.node.id)}
							aria-label="Alpont hozzáadása: {item.node.text}"
							class={[
								'grid size-7 shrink-0 place-items-center rounded-lg transition',
								isRoot
									? 'bg-white/15 text-white hover:bg-white/25'
									: 'text-stone-400 hover:bg-stone-100 hover:text-brand-600 dark:text-stone-500 dark:hover:bg-white/10 dark:hover:text-brand-300'
							]}
						>
							<Plus size={14} strokeWidth={2.5} aria-hidden="true" />
						</button>
					{/if}
				</div>
			{/each}
		</div>
	</div>
</div>
