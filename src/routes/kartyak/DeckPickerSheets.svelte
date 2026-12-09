<script lang="ts">
	import { Check, Shapes } from '@lucide/svelte';
	import type { Subject } from '$lib/curriculum/curriculum';
	import Sheet from '$lib/ui/Sheet.svelte';
	import { optRowBtn, optTile, subjectIcons } from './library-ui';

	interface Props {
		picker: 'subject' | null;
		onClose: () => void;
		dSubject: string;
		subjects: Subject[];
		onSubject: (v: string) => void;
	}

	let {
		picker,
		onClose,
		dSubject,
		subjects,
		onSubject
	}: Props = $props();
</script>

<Sheet open={picker === 'subject'} label="Tantárgy választása" title="Tantárgy" {onClose}>
	<ul class="-mx-1 mt-2 space-y-0.5">
		<li>
			<button
				type="button"
				onclick={() => onSubject('')}
				class={[optRowBtn, !dSubject ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5']}
			>
				<span class={optTile(!dSubject)}><Shapes size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Válassz…</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">Nincs besorolás</span>
				</span>
				{#if !dSubject}
					<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
				{/if}
			</button>
		</li>
		{#each subjects as s (s.id)}
			{@const SIcon = subjectIcons[s.icon] ?? Shapes}
			{@const selected = s.id === dSubject}
			<li>
				<button
					type="button"
					onclick={() => onSubject(s.id)}
					class={[optRowBtn, selected ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5']}
				>
					<span class={optTile(selected)}><SIcon size={18} aria-hidden="true" /></span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">{s.title}</span>
						<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">{s.packCount} csomag</span>
					</span>
					{#if selected}
						<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
					{/if}
				</button>
			</li>
		{/each}
	</ul>
</Sheet>
