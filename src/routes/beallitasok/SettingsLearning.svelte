<script lang="ts">
	import { Check, Languages } from '@lucide/svelte';
	import Toggle from '$lib/components/Toggle.svelte';
	import { canTeach } from '$lib/admin/roles';
	import { resolvePronunciationRecordMode } from '$lib/pronunciation/phoneme-coach';
	import type { AppSettings, PronIpaMode, PronRecordMode } from '$lib/state/settings';
	import type { User } from '$lib/state/auth.svelte';

	interface Props {
		settings: AppSettings;
		user: User | null;
		wordLangs: { subjectId: string; subjectTitle: string }[];
		onToggleWordSubject: (subjectId: string, visible: boolean) => void;
	}

	const IPA_MODE_OPTIONS: { value: PronIpaMode; label: string }[] = [
		{ value: 'never', label: 'Soha' },
		{ value: 'word', label: 'Szónál' },
		{ value: 'always', label: 'Mindig' }
	];

	const RECORD_MODE_OPTIONS: { value: PronRecordMode; label: string }[] = [
		{ value: 'auto', label: 'Auto' },
		{ value: 'manual', label: 'Kézi' }
	];

	let { settings = $bindable(), user, wordLangs, onToggleWordSubject }: Props = $props();

	let showLangs = $derived(settings.homeWords && wordLangs.length > 0);
	let activeRecordMode = $derived(resolvePronunciationRecordMode(settings.pronRecordMode));
</script>

<div class="mt-3 divide-y divide-stone-100 dark:divide-white/5">
	<div class="py-3">
		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-[15px] font-semibold text-ink-900 dark:text-white">Szógyakorlás a főoldalon</p>
			</div>
			<Toggle bind:checked={settings.homeWords} label="Szógyakorlás a főoldalon" />
		</div>
		<div
			class="grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none"
			style:grid-template-rows={showLangs ? '1fr' : '0fr'}
			style:opacity={showLangs ? 1 : 0}
			inert={!showLangs}
			aria-hidden={!showLangs}
		>
			<div class="min-h-0 overflow-hidden">
				{#if wordLangs.length > 0}
					<div class="mt-3 rounded-2xl border border-stone-200/80 bg-stone-50/80 p-3 dark:border-white/10 dark:bg-white/[0.04]">
						<div class="flex items-center gap-1.5 text-[11px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500">
							<Languages size={13} aria-hidden="true" />
							<span>Megjelenő nyelvek</span>
						</div>
						<div class="mt-2.5 flex flex-wrap gap-2">
							{#each wordLangs as lang (lang.subjectId)}
								{@const active = !settings.hiddenWordSubjects.includes(lang.subjectId)}
								<button
									type="button"
									aria-pressed={active}
									onclick={() => onToggleWordSubject(lang.subjectId, !active)}
									class={[
										'flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-bold transition active:scale-[0.97] motion-reduce:transition-none',
										active
											? 'border-brand-500 bg-brand-500 text-white shadow-xs dark:border-brand-400 dark:bg-brand-500'
											: 'border-stone-200 bg-white text-stone-500 hover:border-stone-300 hover:text-ink-900 dark:border-white/10 dark:bg-stone-900 dark:text-stone-400 dark:hover:border-white/20 dark:hover:text-white'
									]}
								>
									{#if active}
										<Check size={14} strokeWidth={3} aria-hidden="true" />
									{/if}
									{lang.subjectTitle}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>
	<div class="flex items-center gap-3 py-3">
		<div class="min-w-0 flex-1">
			<p class="text-[15px] font-semibold text-ink-900 dark:text-white">Bekezdések a leckékben nyitva</p>
		</div>
		<Toggle bind:checked={settings.openAllLessonSections} label="Bekezdések a leckékben nyitva" />
	</div>
	{#if canTeach(user?.role, user?.is_admin)}
		<div class="flex items-center gap-3 py-3">
			<div class="min-w-0 flex-1">
				<p class="text-[15px] font-semibold text-ink-900 dark:text-white">Teljes szöveg a szerkesztőben</p>
			</div>
			<Toggle bind:checked={settings.expandEditorTextareas} label="Teljes szöveg a szerkesztőben" />
		</div>
	{/if}
</div>

<section class="mt-5" aria-labelledby="learning-pron-heading">
	<h3
		id="learning-pron-heading"
		class="mb-2 px-1 text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500"
	>
		Kiejtés gyakorlás
	</h3>

	<div class="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-stone-900">
		<div class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Fonetikus átírás
			</span>
			<div
				role="group"
				aria-label="Fonetikus átírás megjelenítése"
				class="inline-flex shrink-0 rounded-xl bg-stone-100 p-0.5 dark:bg-white/10"
			>
				{#each IPA_MODE_OPTIONS as opt (opt.value)}
					{@const selected = settings.pronIpaMode === opt.value}
					<button
						type="button"
						aria-pressed={selected}
						onclick={() => (settings.pronIpaMode = opt.value)}
						class={[
							'h-7 rounded-[10px] px-2.5 text-[12px] font-bold transition active:scale-[0.97] motion-reduce:transition-none',
							selected
								? 'bg-white text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white'
								: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
						]}
					>
						{opt.label}
					</button>
				{/each}
			</div>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Alap felvételi mód
			</span>
			<div
				role="group"
				aria-label="Alap felvételi mód"
				class="inline-flex shrink-0 rounded-xl bg-stone-100 p-0.5 dark:bg-white/10"
			>
				{#each RECORD_MODE_OPTIONS as opt (opt.value)}
					{@const selected = activeRecordMode === opt.value}
					<button
						type="button"
						aria-pressed={selected}
						onclick={() => (settings.pronRecordMode = opt.value)}
						class={[
							'h-7 rounded-[10px] px-2.5 text-[12px] font-bold transition active:scale-[0.97] motion-reduce:transition-none',
							selected
								? 'bg-white text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white'
								: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
						]}
					>
						{opt.label}
					</button>
				{/each}
			</div>
		</div>

		<div class="flex items-center justify-between gap-3 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Élő mondatkövetés
			</span>
			<Toggle bind:checked={settings.pronLiveTracking} label="Élő mondatkövetés" />
		</div>

		<div class="flex items-center justify-between gap-3 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Hangsúlycsíkok
			</span>
			<Toggle bind:checked={settings.pronShowStressBars} label="Hangsúlycsíkok" />
		</div>

		<div class="flex items-center justify-between gap-3 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Automatikus újrahallgatás
			</span>
			<Toggle bind:checked={settings.pronAutoResume} label="Automatikus újrahallgatás" />
		</div>

		<div class="flex items-center justify-between gap-3 px-3.5 py-2.5">
			<span class="text-[14px] font-semibold text-ink-900 dark:text-white">
				Segédszövegek
			</span>
			<Toggle bind:checked={settings.pronShowHints} label="Segédszövegek" />
		</div>
	</div>
</section>
