<script lang="ts">
	import { ChevronRight, Compass, Layers, ListChecks, Network } from '@lucide/svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import { optRowBtn, optTile } from './library-ui';

	interface Props {
		open: boolean;
		onClose: () => void;
		onDiscover: () => void;
		onCreate: (kind: 'cards' | 'quiz' | 'mindmap') => void;
	}

	let { open, onClose, onDiscover, onCreate }: Props = $props();
</script>

<Sheet {open} label="Hozzáadás" title="Hozzáadás" {onClose}>
	<ul class="mt-2 space-y-0.5">
		<li>
			<button
				type="button"
				data-tutorial="cards-discover"
				onclick={onDiscover}
				class={[optRowBtn, 'hover:bg-stone-100 dark:hover:bg-white/5']}
			>
				<span class={optTile(false)}><Compass size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Felfedezés</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">Hivatalos anyagok böngészése</span>
				</span>
				<ChevronRight size={17} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
			</button>
		</li>
		<li>
			<button
				type="button"
				onclick={() => onCreate('cards')}
				class={[optRowBtn, 'hover:bg-stone-100 dark:hover:bg-white/5']}
			>
				<span class={optTile(false)}><Layers size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Új kártyacsomag</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">Saját szó- vagy tanulókártyák</span>
				</span>
				<ChevronRight size={17} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
			</button>
		</li>
		<li>
			<button
				type="button"
				onclick={() => onCreate('quiz')}
				class={[optRowBtn, 'hover:bg-stone-100 dark:hover:bg-white/5']}
			>
				<span class={optTile(false)}><ListChecks size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Új kvíz</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">7 kérdéstípus önellenőrzővel</span>
				</span>
				<ChevronRight size={17} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
			</button>
		</li>
		<li>
			<button
				type="button"
				onclick={() => onCreate('mindmap')}
				class={[optRowBtn, 'hover:bg-stone-100 dark:hover:bg-white/5']}
			>
				<span class={optTile(false)}><Network size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Új gondolattérkép</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">Fa, térkép és kikérdező mód</span>
				</span>
				<ChevronRight size={17} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
			</button>
		</li>
	</ul>
</Sheet>
