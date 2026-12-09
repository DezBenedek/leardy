<script lang="ts">
	import FontFamilyPicker from '$lib/components/FontFamilyPicker.svelte';
	import Toggle from '$lib/components/Toggle.svelte';
	import { theme } from '$lib/state/theme.svelte';
	import type { AppSettings } from '$lib/state/settings';
	import { themeOptions } from './settings-ui';

	interface Props {
		settings: AppSettings;
	}

	let { settings }: Props = $props();

	const readerSizeOptions = [
		{ value: 0.9, label: 'Kicsi', preview: 13 },
		{ value: 1, label: 'Normál', preview: 16 },
		{ value: 1.15, label: 'Nagy', preview: 19 },
		{ value: 1.3, label: 'Óriás', preview: 23 }
	];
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
