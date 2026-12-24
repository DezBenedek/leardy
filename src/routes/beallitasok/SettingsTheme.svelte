<script lang="ts">
	import FontFamilyPicker from '$lib/components/FontFamilyPicker.svelte';
	import Toggle from '$lib/components/Toggle.svelte';
	import { theme } from '$lib/state/theme.svelte';
	import { BRAND_COLOR_PRESETS, normalizeBrandColor, type AppSettings } from '$lib/state/settings';
	import { brandPalette } from '$lib/state/display';
	import { themeOptions } from './settings-ui';

	interface Props {
		settings: AppSettings;
	}

	let { settings = $bindable() }: Props = $props();

	const readerSizeOptions = [
		{ value: 0.9, label: 'Kicsi', preview: 13 },
		{ value: 1, label: 'Normál', preview: 16 },
		{ value: 1.15, label: 'Nagy', preview: 19 },
		{ value: 1.3, label: 'Óriás', preview: 23 }
	];

	let hexDraft = $state('#966f03');
	let hexError = $state('');

	$effect(() => {
		hexDraft = settings.brandColor;
	});

	function pickPreset(hex: string) {
		hexError = '';
		settings.brandColor = normalizeBrandColor(hex);
		hexDraft = settings.brandColor;
	}

	function onHexInput(value: string) {
		hexDraft = value;
		let hex = value.trim().toLowerCase();
		if (!hex.startsWith('#')) hex = `#${hex}`;
		if (/^#[0-9a-f]{6}$/.test(hex) || /^#[0-9a-f]{3}$/.test(hex)) {
			hexError = '';
			settings.brandColor = normalizeBrandColor(hex);
		} else if (value.trim() === '') {
			hexError = 'Adj meg egy hex kódot, például #966f03.';
		} else {
			hexError = 'Érvénytelen hex kód. Példa: #966f03.';
		}
	}

	const preview = $derived(brandPalette(settings.brandColor));
</script>

<p class="mt-3 text-[13px] font-bold tracking-wide text-stone-400 uppercase dark:text-stone-500">Téma</p>
<div
	role="radiogroup"
	aria-label="Téma"
	class="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-white/10"
>
	{#each themeOptions as opt (opt.id)}
		{@const Icon = opt.icon}
		{@const selected = theme.choice === opt.id}
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			onclick={() => theme.set(opt.id)}
			class={[
				'flex flex-col items-center gap-1 rounded-xl px-2 py-2.5 transition active:scale-[0.97]',
				selected
					? 'bg-white text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white dark:shadow-black/40'
					: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
			]}
		>
			<Icon size={20} />
			<span class={['text-[13px] leading-none', selected ? 'font-extrabold' : 'font-semibold']}>
				{opt.label}
			</span>
		</button>
	{/each}
</div>
<div class="mt-3">
	<FontFamilyPicker bind:value={settings.fontFamily} label="Betűtípus" />
</div>
<p class="mt-4 text-[13px] font-bold tracking-wide text-stone-400 uppercase dark:text-stone-500">Márkaszín</p>
<div class="mt-2 rounded-2xl border border-stone-200 p-3 dark:border-white/10">
	<div class="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Márkaszín előzmények">
		{#each BRAND_COLOR_PRESETS as hex (hex)}
			{@const selected = settings.brandColor.toLowerCase() === hex.toLowerCase()}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				aria-label={hex}
				title={hex}
				onclick={() => pickPreset(hex)}
				style:background-color={hex}
				class={[
					'grid size-11 place-items-center rounded-full transition active:scale-95',
					selected
						? 'ring-2 ring-offset-2 ring-ink-900 dark:ring-white dark:ring-offset-stone-900'
						: 'ring-1 ring-inset ring-black/10 hover:scale-105 dark:ring-white/20'
				]}
			>
				{#if selected}
					<span class="grid size-5 place-items-center rounded-full bg-black/30 text-[12px] font-extrabold text-white">✓</span>
				{/if}
			</button>
		{/each}
	</div>
	<div class="mt-3 flex items-center gap-2.5">
		<label
			class="relative grid size-11 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/20"
			style:background-color={settings.brandColor}
			title="Egyéni szín választása"
		>
			<span class="text-[16px] font-extrabold text-white drop-shadow">+</span>
			<input
				type="color"
				value={settings.brandColor}
				oninput={(e) => onHexInput((e.target as HTMLInputElement).value)}
				class="absolute inset-0 cursor-pointer opacity-0"
				aria-label="Egyéni szín választása"
			/>
		</label>
		<div class="min-w-0 flex-1">
			<label for="brand-hex" class="sr-only">Hex színkód</label>
			<input
				id="brand-hex"
				type="text"
				value={hexDraft}
				oninput={(e) => onHexInput((e.target as HTMLInputElement).value)}
				placeholder="#966f03"
				maxlength={7}
				spellcheck={false}
				autocomplete="off"
				class="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 font-mono text-[15px] text-ink-900 outline-none transition placeholder:text-stone-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 dark:border-white/15 dark:bg-white/5 dark:text-white dark:focus:ring-brand-500/20"
			/>
		</div>
		<span
			class="grid h-11 shrink-0 place-items-center rounded-full px-4 text-[14px] font-bold text-white"
			style:background-color={preview[500]}
		>
			Aa
		</span>
	</div>
	{#if hexError}
		<p class="mt-2 text-[13px] font-semibold text-red-600 dark:text-red-400">{hexError}</p>
	{:else}
		<p class="mt-2 text-[13px] text-stone-500 dark:text-stone-400">Aktuális: <span class="font-mono font-bold">{settings.brandColor}</span> Azonnal érvényesül.</p>
	{/if}
</div>
<p class="mt-4 text-[13px] font-bold tracking-wide text-stone-400 uppercase dark:text-stone-500">Olvasó betűmérete</p>
<div
	role="radiogroup"
	aria-label="Olvasó betűmérete"
	class="mt-2 grid grid-cols-4 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-white/10"
>
	{#each readerSizeOptions as opt (opt.value)}
		{@const selected = settings.readerFontScale === opt.value}
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			onclick={() => (settings.readerFontScale = opt.value)}
			class={[
				'flex flex-col items-center gap-1 rounded-xl px-2 py-2.5 transition active:scale-[0.97]',
				selected
					? 'bg-white text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white dark:shadow-black/40'
					: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
			]}
		>
			<span style="font-size: {opt.preview}px" class="leading-none font-extrabold" aria-hidden="true">A</span>
			<span class={['text-[12px] leading-none', selected ? 'font-extrabold' : 'font-semibold']}>
				{opt.label}
			</span>
		</button>
	{/each}
</div>
<ul class="mt-3 divide-y divide-stone-100 dark:divide-white/5">
	<li class="flex items-center gap-3 py-3">
		<p class="min-w-0 flex-1 text-[15px] font-semibold text-ink-900 dark:text-white">Mozgás csökkentése</p>
		<Toggle bind:checked={settings.reduceMotion} label="Mozgás csökkentése" />
	</li>
	<li class="flex items-center gap-3 py-3">
		<p class="min-w-0 flex-1 text-[15px] font-semibold text-ink-900 dark:text-white">Kompakt lista</p>
		<Toggle bind:checked={settings.compactList} label="Kompakt lista" />
	</li>
</ul>
