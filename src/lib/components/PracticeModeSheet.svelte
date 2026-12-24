<script lang="ts">
	import { Check, Grid2x2, Keyboard, Layers, ListChecks } from '@lucide/svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import { PRACTICE_MODES, type PracticeModeId } from '$lib/deck/practice-modes';

	interface Props {
		open: boolean;
		selected: PracticeModeId;
		onSelect: (mode: PracticeModeId) => void;
		onClose: () => void;
	}

	let { open, selected, onSelect, onClose }: Props = $props();

	const icons: Record<PracticeModeId, typeof Layers> = {
		cards: Layers,
		choice: ListChecks,
		type: Keyboard,
		match: Grid2x2
	};

	const rowBtn =
		'flex w-full items-center gap-2.5 rounded-2xl p-2.5 text-left transition active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100';
	const tile = (active: boolean) =>
		[
			'grid size-9 shrink-0 place-items-center rounded-xl',
			active
				? 'bg-brand-500 text-white'
				: 'bg-stone-100 text-stone-500 dark:bg-white/10 dark:text-stone-300'
		].join(' ');
</script>

<Sheet {open} label="Gyakorlási mód" title="Gyakorlási mód" {onClose}>
	<ul class="-mx-1 mt-2 space-y-0.5">
		{#each PRACTICE_MODES as mode (mode.id)}
			{@const Icon = icons[mode.id]}
			{@const active = mode.id === selected}
			<li>
				<button
					type="button"
					aria-pressed={active}
					onclick={() => {
						onSelect(mode.id);
						onClose();
					}}
					class={[rowBtn, active ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5']}
				>
					<span class={tile(active)}>
						<Icon size={18} aria-hidden="true" />
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">{mode.title}</span>
						<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">{mode.desc}</span>
					</span>
					{#if active}
						<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
					{/if}
				</button>
			</li>
		{/each}
	</ul>
</Sheet>
