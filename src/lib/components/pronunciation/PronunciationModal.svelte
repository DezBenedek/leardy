<script lang="ts">
	import { browser } from '$app/environment';
	import { untrack } from 'svelte';
	import { LoaderCircle, Mic, Play, Square, Volume2, X } from '@lucide/svelte';
	import type { CoachingResult, Lang, LoadProgress, PhonemeCoach, ScoreColor, WordCheckResult } from 'phoneme-engine';
	import type { MicRecorder } from 'phoneme-engine/mic';
	import { portal } from '$lib/components/SubjectPicker.svelte';
	import { ensurePhonemeLanguage, isPhonemeLangLoaded } from '$lib/pronunciation/phoneme-coach';
	import { speakWithPiper, stopPiperPlayback } from '$lib/pronunciation/piper-tts';
	import { speechLangForPhonemeLang } from '$lib/pronunciation/piper-voices';

	interface Props {
		open: boolean;
		word: string;
		lang?: Lang;
		onClose: () => void;
	}

	let { open, word, lang = 'en', onClose }: Props = $props();

	let coach: PhonemeCoach | null = null;
	let mic: MicRecorder | null = null;

	let loading = $state(false);
	let coachReady = $state(false);
	let loadProgress = $state<LoadProgress | null>(null);
	let wordCheck = $state.raw<WordCheckResult | null>(null);
	let recording = $state(false);
	let scoring = $state(false);
	let result = $state.raw<CoachingResult | null>(null);
	let lastAudio = $state.raw<Float32Array | null>(null);
	let lowVolume = $state(false);
	let errorMsg = $state<string | null>(null);
	let ttsBusy = $state(false);
	let ttsPct = $state<number | null>(null);

	let ready = $derived(!loading && coachReady);
	let canClose = $derived(!scoring);

	// A cél szó (target) szótagjai a hangsúlyjelöléssel: a motor minden szótaghoz megadja,
	// hogy a főhangsúly rajta van-e (stress: 1), így felvétel előtt is ki tudjuk írni.
	let targetSyllables = $derived(wordCheck?.target.words[0]?.syllables ?? []);
	let stressedSyllableIndex = $derived(targetSyllables.findIndex((s) => s.stress === 1));

	function syllableIpa(s: { phones: Array<{ ipa: string }> }): string {
		return s.phones.map((p) => p.ipa).join('');
	}

	// IPA-előnézet a szokásos hangsúlyjelöléssel: ˈ a főhangsúlyos szótag előtt, · a szótaghatároknál.
	let ipaWithStress = $derived.by(() => {
		if (targetSyllables.length === 0) return wordCheck?.ipaPreview ?? null;
		const parts = targetSyllables
			.map((s) => {
				const mark = s.stress === 1 ? 'ˈ' : s.stress === 2 ? 'ˌ' : '';
				return `${mark}${syllableIpa(s)}`;
			})
			.filter(Boolean);
		return parts.length > 0 ? parts.join('·') : (wordCheck?.ipaPreview ?? null);
	});

	// A hangsúly-tippet külön, dedikáltan mutatjuk, ezért a sima tipplistából kiszűrjük.
	let visibleTips = $derived.by<string[]>(() => {
		const r = result;
		return r ? r.tips.filter((t) => t !== r.stress.tipHu) : [];
	});

	// Szótag-erősség a felvételből (RMS-arány, százalékos sávszélességgé alakítva):
	// a várt hangsúlyos szótaghoz képest mutatja, melyik szótagot nyomtuk meg erősebben.
	let syllableLevels = $derived.by<number[]>(() => {
		if (!result || !lastAudio || result.stress.syllables.length < 2) return [];
		const audio = lastAudio;
		const sampleRate = 16000;
		const dbs = result.stress.syllables.map((s) => {
			const i0 = Math.max(0, Math.floor(s.start * sampleRate));
			const i1 = Math.min(audio.length, Math.floor(s.end * sampleRate));
			if (i1 - i0 < 320) return -90;
			let sumSq = 0;
			for (let i = i0; i < i1; i++) sumSq += audio[i] * audio[i];
			const rms = Math.sqrt(sumSq / (i1 - i0) + 1e-12);
			return 20 * Math.log10(rms + 1e-9);
		});
		const maxDb = Math.max(...dbs);
		if (maxDb <= -80) return dbs.map(() => 0);
		return dbs.map((db) => Math.max(8, Math.round(Math.pow(10, (db - maxDb) / 20) * 100)));
	});

	function colorClass(color: ScoreColor): string {
		if (color === 'green') return 'text-emerald-600 dark:text-emerald-400';
		if (color === 'yellow') return 'text-amber-600 dark:text-amber-400';
		return 'text-red-600 dark:text-red-400';
	}

	function scoreBadgeClass(color: ScoreColor): string {
		if (color === 'green') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
		if (color === 'yellow') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
		return 'bg-red-500/15 text-red-700 dark:text-red-300';
	}

	function close() {
		if (!canClose) return;
		stopPiperPlayback();
		if (recording) {
			mic?.cancel();
			recording = false;
		}
		onClose();
	}

	let runSeq = 0;
	let lastProgressAt = 0;
	let lastProgressPct = -1;
	let lastProgressPhase = '';

	function updateProgress(p: LoadProgress, seq: number) {
		if (seq !== runSeq) return;
		const now = performance.now();
		const pct = Math.round(p.fraction * 100);
		if (p.phase !== lastProgressPhase || pct === 100 || (now - lastProgressAt >= 120 && pct !== lastProgressPct)) {
			lastProgressAt = now;
			lastProgressPct = pct;
			lastProgressPhase = p.phase;
			loadProgress = p;
		}
	}

	async function initForWord(targetWord: string, targetLang: Lang) {
		if (!browser || !targetWord.trim()) return;
		const seq = ++runSeq;
		errorMsg = null;
		result = null;
		lastAudio = null;
		lowVolume = false;
		wordCheck = null;
		lastProgressAt = 0;
		lastProgressPct = -1;
		lastProgressPhase = '';

		const needsLoad = !isPhonemeLangLoaded(targetLang);
		loading = needsLoad;
		if (needsLoad) {
			loadProgress = {
				lang: targetLang,
				file: 'Előkészítés…',
				phase: 'downloading',
				loaded: 0,
				total: 1,
				fraction: 0.02
			};
		}
		try {
			const [loadedCoach, micMod] = await Promise.all([
				ensurePhonemeLanguage(targetLang, (p) => updateProgress(p, seq)),
				import('phoneme-engine/mic')
			]);
			if (seq !== runSeq) return;
			coach = loadedCoach;
			if (!mic) mic = micMod.createMicRecorder();
			coachReady = true;
			loading = false;
			const checked = await loadedCoach.checkWord(targetWord.trim(), targetLang);
			if (seq === runSeq) wordCheck = checked;
		} catch (e) {
			if (seq !== runSeq) return;
			coachReady = false;
			loading = false;
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült betölteni a kiejtésgyakorlót.';
		}
	}

	$effect(() => {
		const isOpen = open;
		const targetWord = word;
		const targetLang = lang;
		untrack(() => {
			if (!isOpen) {
				runSeq += 1;
				if (recording) {
					mic?.cancel();
					recording = false;
				}
				return;
			}
			void initForWord(targetWord, targetLang);
		});
	});

	$effect(() => {
		if (!open || !browser) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				close();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	async function toggleMic() {
		if (loading || scoring || !coach || !mic) return;
		errorMsg = null;

		if (!recording) {
			try {
				result = null;
				lowVolume = false;
				await mic.start();
				recording = true;
			} catch (e) {
				errorMsg =
					e instanceof Error
						? e.message
						: 'Nem sikerült elindítani a mikrofont. Ellenőrizd az engedélyt!';
			}
			return;
		}

		recording = false;
		scoring = true;
		try {
			const rec = await mic.stop();
			lastAudio = rec.audio;
			lowVolume = rec.lowVolumeWarning;
			const scored = await coach.scoreAudio(rec.audio, word.trim(), lang, {
				skipPreprocess: true,
				target: wordCheck?.target
			});
			result = scored;
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült kiértékelni a kiejtést.';
		} finally {
			scoring = false;
		}
	}

	async function playReference() {
		if (!browser || !word.trim() || ttsBusy) return;
		ttsBusy = true;
		ttsPct = null;
		try {
			await speakWithPiper(word.trim(), speechLangForPhonemeLang(lang), {
				onProgress: (fraction) => {
					ttsPct = fraction < 1 ? Math.round(fraction * 100) : null;
				}
			});
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült lejátszani a példát.';
		} finally {
			ttsBusy = false;
			ttsPct = null;
		}
	}

	async function playMine() {
		if (!browser || !lastAudio) return;
		try {
			const { playPcm16k } = await import('phoneme-engine/tts');
			await playPcm16k(lastAudio, 1.0);
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült visszajátszani a felvételt.';
		}
	}
</script>

{#if open}
	<div use:portal class="fixed inset-0 z-[110] flex items-center justify-center px-4" role="presentation">
		<button
			type="button"
			tabindex="-1"
			aria-label="Bezárás"
			onclick={close}
			class="absolute inset-0 bg-ink-900/55 backdrop-blur-[2px] dark:bg-black/70"
		></button>

		<!-- Pontosan 3/5 magasság, felül és alul 1/5 margóval (20dvh / 60dvh / 20dvh). -->
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Kiejtés gyakorlás: {word}"
			class="anim-pop relative flex h-[60dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-[28px] border border-stone-200 bg-white shadow-2xl dark:border-white/10 dark:bg-stone-900"
		>
			<div class="flex shrink-0 items-center justify-between border-b border-stone-100 px-5 py-3.5 dark:border-white/10">
				<span class="text-[12px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500">
					Kiejtés gyakorlás
				</span>
				<button
					type="button"
					disabled={!canClose}
					onclick={close}
					aria-label="Bezárás"
					class="grid size-8 place-items-center rounded-full bg-stone-100 text-stone-500 transition hover:bg-stone-200 hover:text-ink-900 active:scale-95 disabled:opacity-40 dark:bg-white/10 dark:text-stone-300 dark:hover:bg-white/15 dark:hover:text-white"
				>
					<X size={17} aria-hidden="true" />
				</button>
			</div>

			<div class="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-4 text-center">
				<div class="my-auto w-full">
					{#if result && result.segments.length > 0}
						<p class="font-display text-[32px] leading-tight font-extrabold tracking-tight text-balance sm:text-[38px]">
							{#each result.segments as seg, i (`${i}-${seg.text}`)}
								<span class={colorClass(seg.color)} title={seg.tipHu ?? undefined}>{seg.text}</span>
							{/each}
						</p>
					{:else}
						<p class="font-display text-[32px] leading-tight font-extrabold tracking-tight text-balance text-ink-900 sm:text-[38px] dark:text-white">
							{word}
						</p>
					{/if}

					{#if ipaWithStress}
						<p class="mt-1 text-[14px] font-medium text-stone-400 dark:text-stone-500">
							/{ipaWithStress}/
						</p>
					{/if}

					{#if !result && targetSyllables.length >= 2 && stressedSyllableIndex >= 0}
						<div class="mt-3">
							<p class="text-[15px] font-semibold text-stone-500 dark:text-stone-400">
								{#each targetSyllables as syl, i (i)}
									{#if i > 0}<span class="text-stone-300 dark:text-stone-600">·</span>{/if}
									<span class={syl.stress === 1 ? 'font-extrabold text-brand-600 dark:text-brand-400' : ''}>
										{#if syl.stress === 1}ˈ{:else if syl.stress === 2}ˌ{/if}{syllableIpa(syl)}
									</span>
								{/each}
							</p>
							<p class="mt-1 text-[11px] font-semibold text-stone-400 dark:text-stone-500">
								A hangsúly a {stressedSyllableIndex + 1}. szótagra esik
							</p>
						</div>
					{/if}

					<div class="mt-3 flex flex-wrap items-center justify-center gap-2">
						<button
							type="button"
							disabled={ttsBusy}
							onclick={() => void playReference()}
							class="inline-flex h-9 items-center gap-1.5 rounded-full bg-stone-100 px-3.5 text-[13px] font-bold text-stone-600 transition hover:bg-stone-200 hover:text-ink-900 active:scale-95 disabled:opacity-60 dark:bg-white/10 dark:text-stone-200 dark:hover:bg-white/15 dark:hover:text-white"
						>
							{#if ttsBusy}
								<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
								<span>{ttsPct !== null ? `${ttsPct}%` : 'Hang…'}</span>
							{:else}
								<Volume2 size={15} aria-hidden="true" /> Hallgasd
							{/if}
						</button>
						{#if lastAudio}
							<button
								type="button"
								onclick={() => void playMine()}
								class="inline-flex h-9 items-center gap-1.5 rounded-full bg-stone-100 px-3.5 text-[13px] font-bold text-stone-600 transition hover:bg-stone-200 hover:text-ink-900 active:scale-95 dark:bg-white/10 dark:text-stone-200 dark:hover:bg-white/15 dark:hover:text-white"
							>
								<Play size={14} aria-hidden="true" /> Saját hang
							</button>
						{/if}
					</div>

					{#if loading && loadProgress}
						<div class="mx-auto mt-5 max-w-[280px]">
							<div class="flex items-center justify-between text-[12px] font-semibold text-stone-500 dark:text-stone-400">
								<span class="truncate">
									{loadProgress.phase === 'initializing'
										? 'Modell előkészítése…'
										: loadProgress.phase === 'cache'
											? 'Betöltés gyorsítótárból…'
											: 'Hangmodell letöltése…'}
								</span>
								<span class="tabular-nums">{Math.round(loadProgress.fraction * 100)}%</span>
							</div>
							<div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10">
								<div
									class="h-full rounded-full bg-brand-500 transition-all duration-200"
									style:width={`${Math.round(loadProgress.fraction * 100)}%`}
								></div>
							</div>
						</div>
					{/if}

					{#if result}
						<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
							<span class={['inline-flex items-center rounded-full px-3.5 py-1 text-[14px] font-extrabold tabular-nums', scoreBadgeClass(result.color)]}>
								{Math.round(result.overallScore * 100)}%
							</span>
							{#if result.stress.prob !== null}
								<span
									class={[
										'inline-flex items-center rounded-full px-3 py-1 text-[12px] font-bold tabular-nums',
										result.stress.issue
											? 'bg-red-500/15 text-red-700 dark:text-red-300'
											: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
									]}
									title="Szóhangsúly"
								>
									Hangsúly: {Math.round(result.stress.prob * 100)}%{result.stress.issue ? ' (elcsúszott)' : ''}
								</span>
							{/if}
						</div>

						{#if result.stress.syllables.length >= 2}
							<div class="mt-3 rounded-xl bg-stone-50 px-3 py-2.5 text-left dark:bg-white/5">
								<p class="text-[10px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500">
									Szótagok hangsúlya
								</p>
								<ul class="mt-1.5 space-y-1.5">
									{#each result.stress.syllables as syl, i (i)}
										{@const expected = syl.stressExpected === 1}
										{@const heardWrong =
											result.stress.issue &&
											result.stress.heardStressedIndex === i &&
											result.stress.expectedStressedIndex !== i}
										<li class="flex items-center gap-2 text-[12px]">
											<span
												class={[
													'min-w-0 truncate',
													expected ? 'font-extrabold text-ink-900 dark:text-white' : 'font-medium text-stone-500 dark:text-stone-400',
													heardWrong ? 'text-red-600 dark:text-red-400' : ''
												]}
											>
												{#if expected}ˈ{/if}{syl.text || (targetSyllables[i] ? syllableIpa(targetSyllables[i]) : `${i + 1}. szótag`)}
											</span>
											{#if expected && !heardWrong}
												<span class="shrink-0 rounded-full bg-brand-500/15 px-1.5 py-0.5 text-[9px] font-extrabold text-brand-700 dark:text-brand-300">
													várt hangsúly
												</span>
											{/if}
											{#if heardWrong}
												<span class="shrink-0 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[9px] font-extrabold text-red-700 dark:text-red-300">
													így nyomtad meg
												</span>
											{/if}
											<span class="ml-auto flex shrink-0 items-center gap-1.5">
												{#if syl.stressProb !== null}
													<span class="font-bold text-stone-500 tabular-nums dark:text-stone-400">
														{Math.round(syl.stressProb * 100)}%
													</span>
												{:else if syllableLevels[i] !== undefined}
													<span
														class="block h-1.5 overflow-hidden rounded-full bg-stone-200 dark:bg-white/10"
														style="width: 3.5rem"
														title="Szótag erőssége"
													>
														<span
															class={['block h-full rounded-full', heardWrong ? 'bg-red-500' : expected ? 'bg-brand-500' : 'bg-stone-400 dark:bg-stone-500']}
															style:width={`${syllableLevels[i]}%`}
														></span>
													</span>
												{/if}
											</span>
										</li>
									{/each}
								</ul>
							</div>
						{/if}

						{#if result.stress.issue && result.stress.tipHu}
							<p class="mt-2 rounded-xl bg-red-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
								{result.stress.tipHu}
							</p>
						{/if}

						{#if visibleTips.length > 0}
							<ul class="mt-3 space-y-1.5 text-left">
								{#each visibleTips.slice(0, 3) as tip, i (i)}
									<li class="rounded-xl bg-stone-50 px-3 py-2 text-[12px] leading-snug font-medium text-ink-600 dark:bg-white/5 dark:text-stone-300">
										{tip}
									</li>
								{/each}
							</ul>
						{/if}
					{/if}

					{#if lowVolume && !result?.tips.length}
						<p class="mt-3 text-[12px] font-medium text-amber-600 dark:text-amber-400">
							Kicsit halk volt a felvétel, beszélj közelebb a mikrofonhoz!
						</p>
					{/if}

					{#if errorMsg}
						<div role="alert" class="mt-3 rounded-xl bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
							{errorMsg}
						</div>
					{/if}
				</div>
			</div>

			<div class="flex shrink-0 flex-col items-center border-t border-stone-100 px-5 pt-3.5 pb-4 dark:border-white/10">
				<button
					type="button"
					disabled={loading || scoring || (!ready && !recording)}
					onclick={() => void toggleMic()}
					aria-label={recording ? 'Felvétel vége' : 'Felvétel kezdése'}
					class={[
						'grid size-16 place-items-center rounded-full text-white shadow-lg transition active:scale-95 disabled:opacity-45 motion-reduce:transition-none',
						recording
							? 'animate-pulse bg-red-500 shadow-red-500/35 hover:bg-red-600'
							: 'bg-brand-600 shadow-brand-600/30 hover:bg-brand-700 dark:bg-brand-500 dark:hover:bg-brand-400'
					]}
				>
					{#if scoring}
						<LoaderCircle size={26} class="animate-spin" aria-hidden="true" />
					{:else if recording}
						<Square size={22} fill="currentColor" aria-hidden="true" />
					{:else}
						<Mic size={26} aria-hidden="true" />
					{/if}
				</button>
				<span class="mt-2 text-[13px] font-extrabold text-ink-900 dark:text-white">
					{#if loading}
						Betöltés…
					{:else if scoring}
						Elemzés…
					{:else if recording}
						Vége
					{:else}
						Kezdés
					{/if}
				</span>
			</div>
		</div>
	</div>
{/if}
