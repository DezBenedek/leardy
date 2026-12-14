<script lang="ts">
	import { ChevronDown } from '@lucide/svelte';
	import Button from '$lib/ui/Button.svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import { cardInput, pickRowBtn } from './library-ui';

	interface Props {
		open: boolean;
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
		onClose,
		dTitle = $bindable(),
		dDescription = $bindable(),
		dSubjectTitle,
		dBusy,
		onPickSubject,
		onSave
	}: Props = $props();
</script>

<Sheet {open} label="Új kártyacsomag" title="Új kártyacsomag" {onClose}>
	<p class="mt-1 text-sm text-stone-500 dark:text-stone-400">Alapértelmezetten csak te látod.</p>
	<label class="mt-4 block text-[13px] font-semibold text-ink-900 dark:text-white" for="deck-title">
		Cím
		<input
			id="deck-title"
			bind:value={dTitle}
			placeholder="Pl. Angol szavak 1"
			maxlength={80}
			class="mt-1.5 {cardInput} w-full"
		/>
	</label>
	<label class="mt-3 block text-[13px] font-semibold text-ink-900 dark:text-white" for="deck-description">
		Leírás <span class="font-normal text-stone-400">(nem kötelező)</span>
		<textarea
			id="deck-description"
			bind:value={dDescription}
			placeholder="Pl. Alap szavak utazáshoz."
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
			{dBusy ? 'Mentés…' : 'Csomag létrehozása'}
		</Button>
	</div>
</Sheet>
