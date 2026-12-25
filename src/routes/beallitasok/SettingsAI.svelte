<script lang="ts">
	import { browser } from '$app/environment';
	import { Check, Download, LoaderCircle, Trash2, Volume2 } from '@lucide/svelte';
	import type { VoiceId } from '@mintplex-labs/piper-tts-web';
	import type { LoadProgress } from 'phoneme-engine';
	import Toggle from '$lib/components/Toggle.svelte';
	import type { AppSettings, PronIpaMode, PronRecordMode } from '$lib/state/settings';
	import { toast } from '$lib/state/toast.svelte';
	import {
		PIPER_LANGUAGE_GROUPS,
		type SupportedPhonemeLang,
		type SupportedVoiceLang,
		type VoiceGender
	} from '$lib/pronunciation/piper-voices';
	import {
		downloadPiperVoice,
		listStoredPiperVoices,
		playVoiceSample,
		removePiperVoice,
		stopPiperPlayback
	} from '$lib/pronunciation/piper-tts';
	import {
		PHONEME_CORE_SIZE_MB,
		PHONEME_LANGUAGES,
		SILERO_VAD_SIZE_MB,
		clearAllPhonemeCache,
		downloadPhonemeCore,
		downloadSileroVad,
		ensurePhonemeLanguage,
		getPhonemeCacheStatus,
		removePhonemeLanguage,
		removeSileroVad,
		resolvePronunciationRecordMode,
		type PhonemeCacheStatus
	} from '$lib/pronunciation/phoneme-coach';

	let {
		settings = $bindable(),
		onVoiceChange
	}: {
		settings: AppSettings;
		onVoiceChange: (lang: SupportedVoiceLang, gender: VoiceGender) => void;
	} = $props();

	let storedVoices = $state(new Set<VoiceId>());
	let playingSampleId = $state<VoiceId | null>(null);
	let downloadingVoiceId = $state<VoiceId | null>(null);
	let voiceProgress = $state<number | null>(null);
	let removingVoiceId = $state<VoiceId | null>(null);

	let phonemeStatus = $state<PhonemeCacheStatus>({
		coreCached: false,
		vadCached: false,
		languages: { en: false, de: false, it: false }
	});
	let downloadingPhoneme = $state<SupportedPhonemeLang | 'core' | null>(null);
	let phonemeProgress = $state<LoadProgress | null>(null);
	let coreDownloadPct = $state<number | null>(null);
	let removingPhoneme = $state<SupportedPhonemeLang | 'all' | null>(null);
	let downloadingVad = $state(false);
	let vadDownloadPct = $state<number | null>(null);
	let removingVad = $state(false);

	const IPA_MODE_OPTIONS: { value: PronIpaMode; label: string }[] = [
		{ value: 'never', label: 'Soha' },
		{ value: 'word', label: 'Szónál' },
		{ value: 'always', label: 'Mindig' }
	];

	const RECORD_MODE_OPTIONS: { value: PronRecordMode; label: string }[] = [
		{ value: 'auto', label: 'Auto' },
		{ value: 'manual', label: 'Kézi' }
	];

	let activeRecordMode = $derived(resolvePronunciationRecordMode(settings.pronRecordMode));

	function stopSamplePlayback() {
		stopPiperPlayback();
		playingSampleId = null;
	}

	/* A modellletöltések felugró, folyamatjelzős toastban látszanak, a panel bezárása után is. */
	let downloadToastId: number | null = null;

	function beginDownloadToast(title: string, message?: string) {
		downloadToastId = toast.progress(title, message ?? 'A letöltés a háttérben folytatódik.', 0);
	}

	function updateDownloadToast(fraction: number, message?: string) {
		if (downloadToastId !== null) toast.updateProgress(downloadToastId, fraction, message);
	}

	function endDownloadToast() {
		downloadToastId = null;
	}

	function genderOf(lang: SupportedVoiceLang): VoiceGender {
		if (lang === 'hu') return settings.aiVoiceHu;
		if (lang === 'de') return settings.aiVoiceDe;
		if (lang === 'it') return settings.aiVoiceIt;
		return settings.aiVoiceEn;
	}

	function setGender(lang: SupportedVoiceLang, gender: VoiceGender) {
		if (genderOf(lang) === gender) return;
		stopSamplePlayback();
		onVoiceChange(lang, gender);
	}

	async function refreshAll() {
		if (!browser) return;
		const [voices, pStatus] = await Promise.all([
			listStoredPiperVoices(),
			getPhonemeCacheStatus()
		]);
		storedVoices = new Set(voices);
		phonemeStatus = pStatus;
	}

	$effect(() => {
		void refreshAll();
		return () => {
			stopSamplePlayback();
		};
	});

	async function playSample(voiceId: VoiceId, sampleUrl: string) {
		if (playingSampleId === voiceId) {
			stopSamplePlayback();
			return;
		}
		stopSamplePlayback();
		playingSampleId = voiceId;
		try {
			await playVoiceSample(sampleUrl);
		} catch (e) {
			toast.error(
				'Nem sikerült lejátszani a hangmintát',
				e instanceof Error ? e.message : 'Próbáld újra később!'
			);
		} finally {
			if (playingSampleId === voiceId) playingSampleId = null;
		}
	}

	async function downloadVoice(voiceId: VoiceId, label?: string) {
		if (downloadingVoiceId || removingVoiceId) return;
		downloadingVoiceId = voiceId;
		voiceProgress = 0.02;
		beginDownloadToast('Felolvasó hang letöltése…', label);
		updateDownloadToast(0.02, label);
		try {
			await downloadPiperVoice(voiceId, (fraction) => {
				voiceProgress = fraction;
				updateDownloadToast(fraction, label);
			});
			await refreshAll();
			toast.success('Felolvasó hang letöltve.');
		} catch (e) {
			toast.error(
				'Nem sikerült letölteni a hangot',
				e instanceof Error ? e.message : 'Ellenőrizd az internetkapcsolatot!'
			);
		} finally {
			endDownloadToast();
			downloadingVoiceId = null;
			voiceProgress = null;
		}
	}

	async function deleteVoice(voiceId: VoiceId) {
		if (downloadingVoiceId || removingVoiceId) return;
		removingVoiceId = voiceId;
		try {
			await removePiperVoice(voiceId);
			await refreshAll();
			toast.success('Hang törölve a helyi tárhelyből.');
		} catch {
			toast.error('Nem sikerült törölni a hangot.');
		} finally {
			removingVoiceId = null;
		}
	}

	let lastPhonemeAt = 0;
	let lastPhonemePct = -1;
	let lastPhonemePhase = '';

	function updatePhonemeProgress(p: LoadProgress) {
		const now = performance.now();
		const pct = Math.round(p.fraction * 100);
		if (
			p.phase !== lastPhonemePhase ||
			pct === 100 ||
			(now - lastPhonemeAt >= 120 && pct !== lastPhonemePct)
		) {
			lastPhonemeAt = now;
			lastPhonemePct = pct;
			lastPhonemePhase = p.phase;
			phonemeProgress = p;
			updateDownloadToast(p.fraction, phaseLabel(p.phase));
		}
	}

	async function downloadCore() {
		if (downloadingPhoneme || removingPhoneme) return;
		downloadingPhoneme = 'core';
		coreDownloadPct = 0;
		beginDownloadToast('Fonéma alapmodell letöltése…');
		let lastAt = 0;
		let lastPct = -1;
		try {
			await downloadPhonemeCore((fraction) => {
				const now = performance.now();
				const pct = Math.round(fraction * 100);
				if (pct === 100 || (now - lastAt >= 120 && pct !== lastPct)) {
					lastAt = now;
					lastPct = pct;
					coreDownloadPct = pct;
					updateDownloadToast(fraction);
				}
			});
			await refreshAll();
			toast.success('Alapmodell letöltve.');
		} catch (e) {
			toast.error(
				'Nem sikerült letölteni az alapmodellt',
				e instanceof Error ? e.message : 'Ellenőrizd az internetkapcsolatot!'
			);
		} finally {
			endDownloadToast();
			downloadingPhoneme = null;
			coreDownloadPct = null;
		}
	}

	async function downloadPhoneme(lang: SupportedPhonemeLang) {
		if (downloadingPhoneme || removingPhoneme) return;
		const willFetchCore = !phonemeStatus.coreCached;
		downloadingPhoneme = lang;
		lastPhonemeAt = 0;
		lastPhonemePct = -1;
		lastPhonemePhase = '';
		phonemeProgress = {
			lang,
			file: 'Előkészítés…',
			phase: 'downloading',
			loaded: 0,
			total: 1,
			fraction: 0.02
		};
		beginDownloadToast(
			willFetchCore ? 'Alapmodell és nyelvi modell letöltése…' : 'Fonéma modell letöltése…'
		);
		updateDownloadToast(0.02, 'Letöltés…');
		try {
			// A phoneme-engine a nyelv betöltésekor az alapmodellt is letölti és gyorsítótárazza, ha még hiányzik.
			await ensurePhonemeLanguage(lang, updatePhonemeProgress);
			await refreshAll();
			toast.success(
				willFetchCore
					? 'Alapmodell és nyelvi modell letöltve.'
					: 'Fonéma analizáló modell letöltve.'
			);
		} catch (e) {
			toast.error(
				'Nem sikerült letölteni a modellt',
				e instanceof Error ? e.message : 'Ellenőrizd az internetkapcsolatot!'
			);
		} finally {
			endDownloadToast();
			downloadingPhoneme = null;
			phonemeProgress = null;
		}
	}

	async function deletePhoneme(lang: SupportedPhonemeLang) {
		if (downloadingPhoneme || removingPhoneme) return;
		removingPhoneme = lang;
		try {
			await removePhonemeLanguage(lang);
			await refreshAll();
			toast.success('Nyelvi modell törölve.');
		} catch {
			toast.error('Nem sikerült törölni a nyelvi modellt.');
		} finally {
			removingPhoneme = null;
		}
	}

	async function deleteAllPhoneme() {
		if (downloadingPhoneme || removingPhoneme) return;
		removingPhoneme = 'all';
		try {
			await clearAllPhonemeCache();
			await refreshAll();
			toast.success('Fonéma analizáló tárhely kiürítve.');
		} catch {
			toast.error('Nem sikerült törölni a modelleket.');
		} finally {
			removingPhoneme = null;
		}
	}

	async function downloadVad() {
		if (downloadingVad || removingVad) return;
		downloadingVad = true;
		vadDownloadPct = 0;
		beginDownloadToast('Silero VAD v5 letöltése…');
		let lastAt = 0;
		let lastPct = -1;
		try {
			await downloadSileroVad((fraction) => {
				const now = performance.now();
				const pct = Math.round(fraction * 100);
				if (pct === 100 || (now - lastAt >= 120 && pct !== lastPct)) {
					lastAt = now;
					lastPct = pct;
					vadDownloadPct = pct;
					updateDownloadToast(fraction);
				}
			});
			await refreshAll();
			toast.success('Silero VAD v5 letöltve.');
		} catch (e) {
			toast.error(
				'Nem sikerült letölteni a Silero VAD v5 modellt',
				e instanceof Error ? e.message : 'Ellenőrizd az internetkapcsolatot!'
			);
		} finally {
			endDownloadToast();
			downloadingVad = false;
			vadDownloadPct = null;
		}
	}

	async function deleteVad() {
		if (downloadingVad || removingVad) return;
		removingVad = true;
		try {
			await removeSileroVad();
			await refreshAll();
			toast.success('Silero VAD v5 törölve a helyi tárhelyből.');
		} catch {
			toast.error('Nem sikerült törölni a Silero VAD v5 modellt.');
		} finally {
			removingVad = false;
		}
	}

	function phaseLabel(phase: LoadProgress['phase']): string {
		if (phase === 'initializing') return 'Inicializálás…';
		if (phase === 'cache') return 'Betöltés gyorsítótárból…';
		return 'Letöltés…';
	}
</script>

<div class="mt-2 space-y-5 pb-2">
	<section aria-labelledby="ai-voices-heading">
		<div class="mb-2 flex items-baseline justify-between gap-2 px-1">
			<h3
				id="ai-voices-heading"
				class="text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500"
			>
				Felolvasók
			</h3>
		</div>

		<div class="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-stone-900">
			{#each PIPER_LANGUAGE_GROUPS as group (group.lang)}
				{@const activeGender = genderOf(group.lang)}
				{@const activeSpec = group.voices[activeGender]}
				{@const isStored = storedVoices.has(activeSpec.id)}
				{@const isPlaying = playingSampleId === activeSpec.id}
				{@const isDownloading = downloadingVoiceId === activeSpec.id}

				<div class="px-3.5 py-2.5">
					<div class="flex items-center gap-2.5">
						<div class="min-w-0 flex-1">
							<div class="flex items-center gap-1.5">
								<span class="text-[14px] font-extrabold text-ink-900 dark:text-white">
									{group.title}
								</span>
								{#if isStored}
									<Check size={13} strokeWidth={3} class="shrink-0 text-emerald-500" aria-label="Letöltve" />
								{/if}
							</div>
							<span class="block truncate text-[11px] font-medium text-stone-400 dark:text-stone-500">
								{activeSpec.label} [{activeSpec.quality}]{isStored ? '' : ` · ~${activeSpec.approxSizeMb} MB`}
							</span>
						</div>

						<div
							role="group"
							aria-label={`${group.title} hangválasztás`}
							class="inline-flex shrink-0 rounded-xl bg-stone-100 p-0.5 dark:bg-white/10"
						>
							{#each (['male', 'female'] as const) as gender (gender)}
								{@const selected = activeGender === gender}
								{@const genderStored = storedVoices.has(group.voices[gender].id)}
								<button
									type="button"
									aria-pressed={selected}
									title={genderStored ? 'Letöltve' : undefined}
									onclick={() => setGender(group.lang, gender)}
									class={[
										'h-7 rounded-[10px] px-2.5 text-[12px] font-bold transition active:scale-[0.97] motion-reduce:transition-none',
										selected
											? 'bg-white shadow-sm dark:bg-stone-800'
											: genderStored
												? 'hover:bg-white/60 dark:hover:bg-white/5'
												: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white',
										genderStored
											? 'text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300'
											: selected
												? 'text-ink-900 dark:text-white'
												: ''
									]}
								>
									{gender === 'male' ? 'Férfi' : 'Nő'}
								</button>
							{/each}
						</div>

						<button
							type="button"
							onclick={() => void playSample(activeSpec.id, activeSpec.sampleUrl)}
							aria-label={`${group.title} hangminta lejátszása`}
							title="Próba (MP3 minta)"
							class={[
								'grid size-8 shrink-0 place-items-center rounded-xl transition active:scale-95',
								isPlaying
									? 'bg-brand-500 text-white'
									: 'bg-stone-100 text-ink-900 hover:bg-stone-200 dark:bg-white/10 dark:text-white dark:hover:bg-white/15'
							]}
						>
							<Volume2 size={15} class={isPlaying ? 'animate-pulse' : ''} aria-hidden="true" />
						</button>

						{#if isStored}
							<button
								type="button"
								disabled={downloadingVoiceId !== null || removingVoiceId !== null}
								onclick={() => void deleteVoice(activeSpec.id)}
								aria-label={`${group.title} hang törlése`}
								title="Letöltött hang törlése"
								class="grid size-8 shrink-0 place-items-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-stone-500 dark:hover:bg-red-500/15 dark:hover:text-red-400"
							>
								<Trash2 size={15} aria-hidden="true" />
							</button>
						{:else}
							<button
								type="button"
								disabled={downloadingVoiceId !== null || removingVoiceId !== null}
								onclick={() => void downloadVoice(activeSpec.id, `${group.title} hang: ${activeSpec.label}`)}
								aria-label={`${group.title} hang letöltése`}
								title={`Letöltés (~${activeSpec.approxSizeMb} MB)`}
								class="grid size-8 shrink-0 place-items-center rounded-xl bg-stone-100 text-stone-600 transition hover:bg-stone-200 hover:text-ink-900 active:scale-95 disabled:opacity-40 dark:bg-white/10 dark:text-stone-300 dark:hover:bg-white/15 dark:hover:text-white"
							>
								{#if isDownloading}
									<LoaderCircle size={15} class="animate-spin" aria-hidden="true" />
								{:else}
									<Download size={15} aria-hidden="true" />
								{/if}
							</button>
						{/if}
					</div>

				</div>
			{/each}
		</div>
	</section>

	<section aria-labelledby="ai-phoneme-heading">
		<div class="mb-2 flex items-baseline justify-between gap-2 px-1">
			<h3
				id="ai-phoneme-heading"
				class="text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500"
			>
				Fonéma analizáló
			</h3>
		</div>

		<div class="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-stone-900">
			<div class="px-3.5 py-2.5">
				<div class="flex items-center justify-between gap-2">
					<div class="min-w-0">
						<span class="text-[13px] font-extrabold text-ink-900 dark:text-white">
							Alapmodell
						</span>
						<span class="ml-1.5 text-[11px] font-semibold tabular-nums">
							{#if phonemeStatus.coreCached}
								<span class="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
									<Check size={12} strokeWidth={3} aria-hidden="true" /> Letöltve
								</span>
							{:else}
								<span class="text-stone-400 dark:text-stone-500">~{PHONEME_CORE_SIZE_MB} MB</span>
							{/if}
						</span>
					</div>

					{#if phonemeStatus.coreCached}
						<button
							type="button"
							disabled={downloadingPhoneme !== null || removingPhoneme !== null}
							onclick={() => void deleteAllPhoneme()}
							class="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[12px] font-bold text-stone-500 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-stone-400 dark:hover:bg-red-500/15 dark:hover:text-red-400"
						>
							<Trash2 size={14} aria-hidden="true" />
							<span>Összes törlése</span>
						</button>
					{:else}
						<button
							type="button"
							disabled={downloadingPhoneme !== null || removingPhoneme !== null}
							onclick={() => void downloadCore()}
							class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-stone-100 px-3 text-[12px] font-bold text-ink-900 transition hover:bg-stone-200 active:scale-[0.97] disabled:opacity-40 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
						>
							{#if downloadingPhoneme === 'core'}
								<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
								<span class="tabular-nums">{coreDownloadPct ?? 0}%</span>
							{:else if downloadingPhoneme !== null}
								<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
								<span>Töltés…</span>
							{:else}
								<Download size={14} aria-hidden="true" />
								<span>Letöltés</span>
							{/if}
						</button>
					{/if}
				</div>

			</div>

			{#each PHONEME_LANGUAGES as item (item.lang)}
				{@const cached = phonemeStatus.languages[item.lang]}
				{@const isDownloading = downloadingPhoneme === item.lang}
				{@const pct = isDownloading && phonemeProgress ? Math.round(phonemeProgress.fraction * 100) : null}

				<div class="px-3.5 py-2.5">
					<div class="flex items-center gap-2.5">
						<div class="min-w-0 flex-1">
							<span class="text-[14px] font-extrabold text-ink-900 dark:text-white">
								{item.title}
							</span>
							<span class="ml-1.5 text-[11px] font-semibold tabular-nums">
								{#if cached}
									<span class="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
										<Check size={12} strokeWidth={3} aria-hidden="true" /> Letöltve
									</span>
								{:else}
									<span class="text-stone-400 dark:text-stone-500">~{item.approxSizeMb} MB</span>
								{/if}
							</span>
						</div>

						{#if cached}
							<button
								type="button"
								disabled={downloadingPhoneme !== null || removingPhoneme !== null}
								onclick={() => void deletePhoneme(item.lang)}
								aria-label={`${item.title} fonéma modell törlése`}
								title="Nyelvi modell törlése"
								class="grid size-8 shrink-0 place-items-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-stone-500 dark:hover:bg-red-500/15 dark:hover:text-red-400"
							>
								<Trash2 size={15} aria-hidden="true" />
							</button>
						{:else}
							<button
								type="button"
								disabled={downloadingPhoneme !== null || removingPhoneme !== null}
								onclick={() => void downloadPhoneme(item.lang)}
								class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-stone-100 px-3 text-[12px] font-bold text-ink-900 transition hover:bg-stone-200 active:scale-[0.97] disabled:opacity-40 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
							>
								{#if isDownloading}
									<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
									<span class="tabular-nums">{pct ?? 0}%</span>
								{:else}
									<Download size={14} aria-hidden="true" />
									<span>Letöltés</span>
								{/if}
							</button>
						{/if}
					</div>

				</div>
			{/each}
		</div>
	</section>

	<section aria-labelledby="ai-vad-heading">
		<div class="mb-2 flex items-baseline justify-between gap-2 px-1">
			<h3
				id="ai-vad-heading"
				class="text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500"
			>
				Beszédészlelés
			</h3>
		</div>

		<div class="rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-white/10 dark:bg-stone-900">
			<div class="flex items-center gap-2.5">
				<div class="min-w-0 flex-1">
					<div class="flex flex-wrap items-baseline gap-x-1.5">
						<span class="text-[14px] font-extrabold text-ink-900 dark:text-white">
							Silero VAD v5
						</span>
						<span class="text-[11px] font-semibold tabular-nums">
							{#if phonemeStatus.vadCached}
								<span class="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
									<Check size={12} strokeWidth={3} aria-hidden="true" /> Letöltve
								</span>
							{:else}
								<span class="text-stone-400 dark:text-stone-500">~{String(SILERO_VAD_SIZE_MB).replace('.', ',')} MB</span>
							{/if}
						</span>
					</div>
					<p class="mt-0.5 text-[11px] font-medium text-stone-400 dark:text-stone-500">
						Pontos beszédkezdet és csendérzékelés (nincs letöltve: RMS tartalék).
					</p>
				</div>

				{#if phonemeStatus.vadCached}
					<button
						type="button"
						disabled={downloadingVad || removingVad}
						onclick={() => void deleteVad()}
						aria-label="Silero VAD v5 törlése"
						title="Silero VAD v5 törlése"
						class="grid size-8 shrink-0 place-items-center rounded-xl text-stone-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-stone-500 dark:hover:bg-red-500/15 dark:hover:text-red-400"
					>
						<Trash2 size={15} aria-hidden="true" />
					</button>
				{:else}
					<button
						type="button"
						disabled={downloadingVad || removingVad}
						onclick={() => void downloadVad()}
						class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-stone-100 px-3 text-[12px] font-bold text-ink-900 transition hover:bg-stone-200 active:scale-[0.97] disabled:opacity-40 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
					>
						{#if downloadingVad}
							<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
							<span class="tabular-nums">{vadDownloadPct ?? 0}%</span>
						{:else}
							<Download size={14} aria-hidden="true" />
							<span>Letöltés</span>
						{/if}
					</button>
				{/if}
			</div>
		</div>
	</section>

	<section aria-labelledby="ai-pron-heading">
		<div class="mb-2 flex items-baseline justify-between gap-2 px-1">
			<h3
				id="ai-pron-heading"
				class="text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500"
			>
				Kiejtés gyakorlás
			</h3>
		</div>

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
</div>
