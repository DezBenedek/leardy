<script lang="ts">
	import { ChevronDown } from '@lucide/svelte';
	import Button from '$lib/ui/Button.svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import { cardInput, pickRowBtn } from './library-ui';

	interface Props {
		open: boolean;
		kind?: 'cards' | 'quiz' | 'mindmap';
		onClose: () => void;
		dTitle: string;
		dDescription: string;
		dSubjectTitle: string;
		dBusy: boolean;
		onPickSubject: () => void;
		onSave: () => void;
	}

	let {
		open,
		kind = 'cards',
		onClose,
		dTitle = $bindable(),
		dDescription = $bindable(),
		dSubjectTitle,
		dBusy,
		onPickSubject,
		onSave
	}: Props = $props();

	const copy = $derived(
		kind === 'quiz'
			? {
					heading: 'Új kvíz',
					titlePlaceholder: 'Pl. Francia forradalom kvíz',
					descPlaceholder: 'Pl. Gyakorló kérdések a pénteki dolgozatra.',
					cta: 'Kvíz létrehozása'
				}
			: kind === 'mindmap'
				? {
						heading: 'Új gondolattérkép',
						titlePlaceholder: 'Pl. II. világháború okai',
						descPlaceholder: 'Pl. Fő okok, szövetségi rendszerek és következmények.',
						cta: 'Gondolattérkép létrehozása'
					}
				: {
						heading: 'Új kártyacsomag',
						titlePlaceholder: 'Pl. Angol szavak 1',
						descPlaceholder: 'Pl. Alap szavak utazáshoz.',
						cta: 'Csomag létrehozása'
					}
	);
</script>

<Sheet {open} label={copy.heading} title={copy.heading} {onClose}>
	<p class="mt-1 text-sm text-stone-500 dark:text-stone-400">Alapértelmezetten csak te látod.</p>
	<label class="mt-4 block text-[13px] font-semibold text-ink-900 dark:text-white" for="deck-title">
		Cím
		<input
			id="deck-title"
			bind:value={dTitle}
			placeholder={copy.titlePlaceholder}
			maxlength={80}
			class="mt-1.5 {cardInput} w-full"
		/>
	</label>
	<label class="mt-3 block text-[13px] font-semibold text-ink-900 dark:text-white" for="deck-description">
		Leírás <span class="font-normal text-stone-400">(nem kötelező)</span>
		<textarea
			id="deck-description"
			bind:value={dDescription}
			placeholder={copy.descPlaceholder}
			maxlength={500}
			rows={3}
			class="mt-1.5 {cardInput} w-full resize-none"
		></textarea>
	</label>
	<div class="mt-3 grid gap-2">
		<button type="button" onclick={onPickSubject} class={pickRowBtn}>
			<span class="min-w-0 flex-1">
				<span class="block text-[11px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500">Tantárgy</span>
				<span class="block truncate text-[14px] font-extrabold text-ink-900 dark:text-white">
					{dSubjectTitle || 'Válassz…'}
				</span>
			</span>
			<ChevronDown size={16} class="shrink-0 text-stone-300 dark:text-stone-600" aria-hidden="true" />
		</button>
	</div>
	<div class="mt-4">
		<Button block size="lg" disabled={dBusy} onclick={onSave}>
			{dBusy ? 'Mentés…' : copy.cta}
		</Button>
	</div>
</Sheet>
