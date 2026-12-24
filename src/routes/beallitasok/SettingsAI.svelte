<script lang="ts">
	import { browser } from '$app/environment';
	import { Check, LoaderCircle, Trash2, Volume2 } from '@lucide/svelte';
	import type { VoiceId } from '@mintplex-labs/piper-tts-web';
	import type { AppSettings } from '$lib/state/settings';
	import { saveSettings } from '$lib/state/settings';
	import { toast } from '$lib/state/toast.svelte';
	import {
		PIPER_LANGUAGE_GROUPS,
		type SupportedVoiceLang,
		type VoiceGender
	} from '$lib/pronunciation/piper-voices';
	import {
		listStoredPiperVoices,
		removePiperVoice,
		speakWithPiper
	} from '$lib/pronunciation/piper-tts';

	let { settings }: { settings: AppSettings } = $props();

	let storedVoices = $state(new Set<VoiceId>());
	let testingLang = $state<SupportedVoiceLang | null>(null);
	let downloadProgress = $state<Record<string, number>>({});
	let removingId = $state<VoiceId | null>(null);

	function genderOf(lang: SupportedVoiceLang): VoiceGender {
		if (lang === 'de') return settings.aiVoiceDe;
		if (lang === 'it') return settings.aiVoiceIt;
		return settings.aiVoiceEn;
	}

	function setGender(lang: SupportedVoiceLang, gender: VoiceGender) {
		if (lang === 'de') settings.aiVoiceDe = gender;
		else if (lang === 'it') settings.aiVoiceIt = gender;
		else settings.aiVoiceEn = gender;
		saveSettings($state.snapshot(settings));
	}

	async function refreshStored() {
		if (!browser) return;
		const list = await listStoredPiperVoices();
		storedVoices = new Set(list);
	}

	$effect(() => {
		void refreshStored();
	});

	async function previewVoice(lang: SupportedVoiceLang) {
		if (testingLang) return;
		const group = PIPER_LANGUAGE_GROUPS.find((g) => g.lang === lang);
		if (!group) return;
		const gender = genderOf(lang);
		const spec = group.voices[gender];
		testingLang = lang;
		if (!storedVoices.has(spec.id)) {
			downloadProgress = { ...downloadProgress, [spec.id]: 0.02 };
		}
		try {
			await speakWithPiper(spec.sampleText, group.speechLang, {
				gender,
				fallbackToBrowser: false,
				onProgress: (fraction) => {
					downloadProgress = { ...downloadProgress, [spec.id]: fraction };
				}
			});
			await refreshStored();
		} catch (e) {
			toast.error(
				'Nem sikerült lejátszani a hangmintát',
				e instanceof Error ? e.message : 'Ellenőrizd az internetkapcsolatot!'
			);
		} finally {
			testingLang = null;
			const next = { ...downloadProgress };
			delete next[spec.id];
			downloadProgress = next;
		}
	}

	async function deleteStoredVoice(voiceId: VoiceId) {
		if (removingId || testingLang) return;
		removingId = voiceId;
		try {
			await removePiperVoice(voiceId);
			await refreshStored();
			toast.success('Hang törölve a helyi tárhelyből.');
		} catch {
			toast.error('Nem sikerült törölni a hangot.');
		} finally {
			removingId = null;
		}
	}
</script>

<p class="mt-1 text-[13px] leading-relaxed text-stone-500 dark:text-stone-400">
	Válaszd ki a kiejtéshez és a felolvasáshoz használt Piper TTS hangokat. Az első használatkor a modell egyszer letöltődik a böngészőbe, utána offline is működik.
</p>

<div class="mt-4 space-y-3 pb-2">
	{#each PIPER_LANGUAGE_GROUPS as group (group.lang)}
		{@const activeGender = genderOf(group.lang)}
		{@const activeSpec = group.voices[activeGender]}
		{@const isStored = storedVoices.has(activeSpec.id)}
		{@const isBusy = testingLang === group.lang}
		{@const pct = downloadProgress[activeSpec.id]}

		<section class="rounded-2xl border border-stone-200 bg-white p-3.5 dark:border-white/10 dark:bg-stone-900">
			<div class="flex items-center justify-between gap-2">
				<h3 class="font-display text-[15px] font-extrabold text-ink-900 dark:text-white">
					{group.title}
				</h3>
				<span class="text-[11px] font-bold text-stone-400 tabular-nums dark:text-stone-500">
					{#if isStored}
						<span class="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
							<Check size={12} strokeWidth={3} aria-hidden="true" /> Letöltve
						</span>
					{:else}
						~{activeSpec.approxSizeMb} MB
					{/if}
				</span>
			</div>

			<div
				role="group"
				aria-label={`${group.title} hangválasztás`}
				class="mt-2.5 grid grid-cols-2 gap-1.5 rounded-2xl bg-stone-100 p-1 dark:bg-white/10"
			>
				{#each (['male', 'female'] as const) as gender (gender)}
					{@const spec = group.voices[gender]}
					{@const selected = activeGender === gender}
					<button
						type="button"
						aria-pressed={selected}
						onclick={() => setGender(group.lang, gender)}
						class={[
							'rounded-xl px-2.5 py-2 text-left transition active:scale-[0.98] motion-reduce:transition-none',
							selected
								? 'bg-white text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white'
								: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
						]}
					>
						<span class="block text-[13px] leading-tight font-extrabold">
							{gender === 'male' ? 'Férfi' : 'Nő'}
						</span>
						<span class="mt-0.5 block truncate text-[11px] font-medium opacity-75">
							{spec.label} [{spec.quality}]
						</span>
					</button>
				{/each}
			</div>

			{#if pct !== undefined && !isStored}
				<div class="mt-2.5">
					<div class="flex items-center justify-between text-[11px] font-semibold text-stone-500 dark:text-stone-400">
						<span>Hang letöltése…</span>
						<span class="tabular-nums">{Math.round(pct * 100)}%</span>
					</div>
					<div class="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10">
						<div
							class="h-full rounded-full bg-brand-500 transition-all duration-150"
							style:width={`${Math.round(pct * 100)}%`}
						></div>
					</div>
				</div>
			{/if}

			<div class="mt-2.5 flex items-center gap-2">
				<button
					type="button"
					disabled={testingLang !== null}
					onclick={() => void previewVoice(group.lang)}
					class="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-100 px-3 text-[13px] font-bold text-ink-900 transition hover:bg-stone-200 active:scale-[0.98] disabled:opacity-50 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
				>
					{#if isBusy}
						<LoaderCircle size={15} class="animate-spin" aria-hidden="true" />
						<span>{pct !== undefined && !isStored ? 'Letöltés…' : 'Lejátszás…'}</span>
					{:else}
						<Volume2 size={15} aria-hidden="true" />
						<span>Próba</span>
					{/if}
				</button>

				{#if isStored}
					<button
						type="button"
						disabled={removingId === activeSpec.id || testingLang !== null}
						onclick={() => void deleteStoredVoice(activeSpec.id)}
						aria-label={`${group.title} hang törlése`}
						title="Letöltött hang törlése"
						class="grid size-9 shrink-0 place-items-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-stone-500 dark:hover:bg-red-500/15 dark:hover:text-red-400"
					>
						<Trash2 size={16} aria-hidden="true" />
					</button>
				{/if}
			</div>
		</section>
	{/each}
</div>
