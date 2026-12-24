<script lang="ts">
	import { browser } from '$app/environment';
	import { untrack } from 'svelte';
	import {
		AlertTriangle,
		LoaderCircle,
		Mic,
		Play,
		RotateCcw,
		Square,
		Volume2,
		X
	} from '@lucide/svelte';
	import type {
		CoachingResult,
		GraphemeSegment,
		Lang,
		LoadProgress,
		PhonemeCoach,
		ScoreColor,
		WordCheckResult
	} from 'phoneme-engine';
	import { alignWordGraphemes } from 'phoneme-engine/core';
	import { portal } from '$lib/components/SubjectPicker.svelte';
	import {
		buildPrioritizedTips,
		buildPronunciationSummary,
		buildSegmentDetails,
		combineWordChecks,
		formatIpaWithStress,
		sanitizeTipText,
		splitPhraseTokens
	} from '$lib/pronunciation/feedback-utils';
	import {
		createStableMicRecorder,
		formatMicErrorHu,
		type StableMicRecorder
	} from '$lib/pronunciation/mic-recorder';
	import { playOwnPcm16k, stopOwnAudioPlayback } from '$lib/pronunciation/own-audio-player';
	import {
		ensurePhonemeLanguage,
		isFatalCoachError,
		isPhonemeLangLoaded,
		resetPhonemeCoach,
		schedulePhonemeCoachRelease,
		scoreWithPhonemeCoach
	} from '$lib/pronunciation/phoneme-coach';
	import { speakWithPiper, stopPiperPlayback } from '$lib/pronunciation/piper-tts';
	import { speechLangForPhonemeLang } from '$lib/pronunciation/piper-voices';

	interface Props {
		open: boolean;
		word: string;
		lang?: Lang;
		onClose: () => void;
	}

	const MAX_RECORD_MS = 8000;
	const BAR_WEIGHTS = [0.55, 0.85, 1.0, 0.8, 0.5];

	let { open, word, lang = 'en', onClose }: Props = $props();

	let coach: PhonemeCoach | null = null;
	let mic: StableMicRecorder | null = null;

	let loading = $state(false);
	let coachReady = $state(false);
	let loadProgress = $state<LoadProgress | null>(null);
	let wordCheck = $state.raw<WordCheckResult | null>(null);
	let recording = $state(false);
	let scoring = $state(false);
	let result = $state.raw<CoachingResult | null>(null);
	let lastAudio = $state.raw<Float32Array | null>(null);
	let selectedSegIndex = $state<number | null>(null);
	let lowVolume = $state(false);
	let clipping = $state(false);
	let noticeMsg = $state<string | null>(null);
	let errorMsg = $state<string | null>(null);
	let initFailed = $state(false);
	let ttsBusy = $state(false);
	let ttsPct = $state<number | null>(null);
	let playingMine = $state(false);
	let micLevel = $state(0);
	let recordElapsedMs = $state(0);

	let runSeq = 0;
	let scoreSeq = 0;
	let ttsSeq = 0;
	let mineSeq = 0;
	let lastProgressAt = 0;
	let lastProgressPct = -1;
	let lastProgressPhase = '';
	let levelRaf = 0;
	let pendingLevel = 0;
	let recordStartedAt = 0;
	let recordTimer: ReturnType<typeof setInterval> | null = null;

	let ready = $derived(!loading && coachReady && !initFailed);
	let canClose = $derived(!scoring);

	// Több szavas kifejezésnél (pl. „boarding pass”) minden szónak saját célja és hangsúlya van.
	let targetWords = $derived(wordCheck?.target.words ?? []);
	let targetSyllables = $derived(targetWords.flatMap((w) => w.syllables));
	// Az első szó főhangsúlyos szótagja (az eredmény hangsúlyadata is az első szóra vonatkozik).
	let stressedSyllableIndex = $derived(targetWords[0]?.syllables.findIndex((s) => s.stress === 1) ?? -1);
	let ipaWithStress = $derived.by(() => {
		if (targetWords.length > 1) {
			const parts = targetWords.map((w) => formatIpaWithStress(w.syllables, null)).filter(Boolean);
			return parts.length > 0 ? parts.join(' ') : (wordCheck?.ipaPreview ?? null);
		}
		return formatIpaWithStress(targetSyllables, wordCheck?.ipaPreview ?? null);
	});

	// A szó betűrészeire bontás felvétel előtt is, hogy a hangsúlycsík a jó szótag betűi alá kerüljön.
	let previewSegments = $derived.by<GraphemeSegment[]>(() => {
		if (!wordCheck || targetSyllables.length === 0) return [];
		const phonesOf = (syllables: typeof targetSyllables) =>
			syllables.flatMap((s) => s.phones.map((p) => ({ ipa: p.ipa, prob: 1, status: 'ok' as const })));
		if (targetWords.length <= 1) {
			const phones = phonesOf(targetSyllables);
			if (phones.length === 0) return [];
			return alignWordGraphemes(word.trim(), phones, lang);
		}
		// Kifejezésnél szavanként igazítunk, a szavak között szóköz szegmenssel.
		const out: GraphemeSegment[] = [];
		let phoneOffset = 0;
		targetWords.forEach((tw, wi) => {
			const phones = phonesOf(tw.syllables);
			for (const seg of alignWordGraphemes(tw.text, phones, lang)) {
				out.push({ ...seg, phoneIndices: seg.phoneIndices.map((pi) => pi + phoneOffset) });
			}
			phoneOffset += phones.length;
			if (wi < targetWords.length - 1) {
				out.push({ text: ' ', phoneIndices: [], ipas: [], prob: 1, color: 'green', status: 'ok', tipHu: null });
			}
		});
		return out;
	});

	/** Melyik (cél) szótaghoz tartozik a fonéma a sorszáma alapján. */
	function syllableIndexForPhone(phoneIndex: number): number {
		if (phoneIndex < 0) return -1;
		let acc = 0;
		for (let i = 0; i < targetSyllables.length; i++) {
			acc += targetSyllables[i].phones.length;
			if (phoneIndex < acc) return i;
		}
		return targetSyllables.length - 1;
	}

	/**
	 * A szó alatti hangsúlycsík egy szótaghoz: felvétel előtt sárga a várt hangsúly
	 * helyén, jó hangsúlynál zöld, elcsúszásnál ott piros, ahol a rendszer érzékelte,
	 * és sárga, ahová a hangsúlynak kellene kerülnie.
	 */
	function stressLineFor(sylIdx: number): { cls: string; title: string } | null {
		if (sylIdx < 0) return null;
		const count = result ? result.stress.syllables.length : targetSyllables.length;
		if (count < 2) return null;
		const expected = result ? (result.stress.expectedStressedIndex ?? stressedSyllableIndex) : stressedSyllableIndex;
		if (!result) {
			// Felvétel előtt minden szó saját hangsúlyos szótagja kap sárga csíkot.
			return targetSyllables[sylIdx]?.stress === 1 ? { cls: 'bg-amber-400', title: 'Ide esik a hangsúly' } : null;
		}
		const heard = result.stress.heardStressedIndex ?? null;
		if (!result.stress.issue) {
			return sylIdx === expected ? { cls: 'bg-emerald-500', title: 'A hangsúly helye jó' } : null;
		}
		if (sylIdx === expected && heard !== null && heard !== expected) {
			return { cls: 'bg-amber-400', title: 'Ide tedd a hangsúlyt' };
		}
		if (sylIdx === expected && (heard === expected || heard === null)) {
			return { cls: 'bg-red-500', title: 'Ezen a szótagon gyenge volt a hangsúly' };
		}
		if (heard !== null && sylIdx === heard) {
			return { cls: 'bg-red-500', title: 'Itt érzékelte a hangsúlyt' };
		}
		return null;
	}

	let summary = $derived(result ? buildPronunciationSummary(result) : null);
	let segmentDetails = $derived(result ? buildSegmentDetails(result) : []);
	let selectedSeg = $derived(
		selectedSegIndex !== null ? (segmentDetails[selectedSegIndex] ?? null) : null
	);
	let visibleTips = $derived(result ? buildPrioritizedTips(result, segmentDetails, 3) : []);

	let oovWarnings = $derived.by<string[]>(() => {
		const raw = result?.warnings?.length ? result.warnings : (wordCheck?.warnings ?? []);
		return raw.map(sanitizeTipText).filter(Boolean);
	});

	let elapsedLabel = $derived(`${(recordElapsedMs / 1000).toFixed(1).replace('.', ',')} mp`);

	function textColorClass(color: ScoreColor): string {
		if (color === 'green') return 'text-emerald-600 dark:text-emerald-400';
		if (color === 'yellow') return 'text-amber-600 dark:text-amber-400';
		return 'text-red-600 dark:text-red-400';
	}

	function segmentBtnClass(color: ScoreColor, active: boolean): string {
		const base = textColorClass(color);
		if (active) {
			if (color === 'green') return `${base} bg-emerald-500/15 ring-2 ring-emerald-500/35`;
			if (color === 'yellow') return `${base} bg-amber-500/15 ring-2 ring-amber-500/35`;
			return `${base} bg-red-500/15 ring-2 ring-red-500/35`;
		}
		if (color === 'red') return `${base} underline decoration-red-400/70 decoration-2 underline-offset-4 hover:bg-red-500/10`;
		if (color === 'yellow') return `${base} underline decoration-amber-400/70 decoration-2 underline-offset-4 hover:bg-amber-500/10`;
		return `${base} hover:bg-emerald-500/10`;
	}

	function scoreBadgeClass(color: ScoreColor): string {
		if (color === 'green') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
		if (color === 'yellow') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
		return 'bg-red-500/15 text-red-700 dark:text-red-300';
	}

	function stopRecordTimers() {
		if (recordTimer) {
			clearInterval(recordTimer);
			recordTimer = null;
		}
		if (levelRaf) {
			cancelAnimationFrame(levelRaf);
			levelRaf = 0;
		}
		pendingLevel = 0;
		micLevel = 0;
		recordElapsedMs = 0;
	}

	function stopAllAudio() {
		ttsSeq += 1;
		mineSeq += 1;
		stopPiperPlayback();
		stopOwnAudioPlayback();
		ttsBusy = false;
		ttsPct = null;
		playingMine = false;
	}

	function cancelRecording() {
		stopRecordTimers();
		mic?.cancel();
		recording = false;
	}

	function clearFeedback() {
		result = null;
		selectedSegIndex = null;
		lowVolume = false;
		clipping = false;
		noticeMsg = null;
		errorMsg = null;
	}

	function close() {
		if (!canClose) return;
		schedulePhonemeCoachRelease();
		runSeq += 1;
		scoreSeq += 1;
		stopAllAudio();
		cancelRecording();
		onClose();
	}

	function updateProgress(p: LoadProgress, seq: number) {
		if (seq !== runSeq) return;
		const now = performance.now();
		const pct = Math.round(p.fraction * 100);
		if (
			p.phase !== lastProgressPhase ||
			pct === 100 ||
			(now - lastProgressAt >= 120 && pct !== lastProgressPct)
		) {
			lastProgressAt = now;
			lastProgressPct = pct;
			lastProgressPhase = p.phase;
			loadProgress = p;
		}
	}

	async function initForWord(targetWord: string, targetLang: Lang) {
		if (!browser || !targetWord.trim()) return;
		const seq = ++runSeq;
		scoreSeq += 1;
		stopAllAudio();
		cancelRecording();
		clearFeedback();
		lastAudio = null;
		wordCheck = null;
		initFailed = false;
		coachReady = false;
		lastProgressAt = 0;
		lastProgressPct = -1;
		lastProgressPhase = '';

		const needsLoad = !isPhonemeLangLoaded(targetLang);
		loading = true;
		if (needsLoad) {
			loadProgress = {
				lang: targetLang,
				file: 'Előkészítés…',
				phase: 'downloading',
				loaded: 0,
				total: 1,
				fraction: 0.02
			};
		} else {
			loadProgress = null;
		}
		try {
			const loadedCoach = await ensurePhonemeLanguage(targetLang, (p) => updateProgress(p, seq));
			if (seq !== runSeq) return;
			coach = loadedCoach;
			if (!mic) mic = createStableMicRecorder();
			// Több szavas kifejezésnél szavanként ellenőrizünk, különben a motor az egészet
			// egyetlen (szótárban nem szereplő) szónak veszi és hibás célt készít belőle.
			const phrase = targetWord.trim();
			const phraseTokens = splitPhraseTokens(phrase);
			let checked: WordCheckResult;
			if (phraseTokens.length <= 1) {
				checked = await loadedCoach.checkWord(phrase, targetLang);
			} else {
				const checks = await Promise.all(
					phraseTokens.map((t) => loadedCoach.checkWord(t.token, targetLang))
				);
				checked = combineWordChecks(phrase, checks);
			}
			if (seq !== runSeq) return;
			wordCheck = checked;
			coachReady = true;
			loading = false;
			loadProgress = null;
		} catch (e) {
			if (seq !== runSeq) return;
			if (isFatalCoachError(e)) resetPhonemeCoach();
			coach = null;
			coachReady = false;
			loading = false;
			loadProgress = null;
			initFailed = true;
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
				scoreSeq += 1;
				schedulePhonemeCoachRelease();
				stopAllAudio();
				cancelRecording();
				return;
			}
			void initForWord(targetWord, targetLang);
		});
	});

	function scheduleLevel(level: number) {
		pendingLevel = level;
		if (levelRaf) return;
		levelRaf = requestAnimationFrame(() => {
			levelRaf = 0;
			// Enyhe simítás: felfelé gyorsan, lefelé nyugodtan követi a hangot.
			micLevel = pendingLevel > micLevel ? pendingLevel : micLevel * 0.65 + pendingLevel * 0.35;
		});
	}

	async function finishAndScore() {
		if (!recording || scoring || !coach || !mic) return;
		const myScoreSeq = ++scoreSeq;
		const currentWord = word.trim();
		const currentLang = lang;
		const target = wordCheck?.target;

		recording = false;
		stopRecordTimers();
		scoring = true;
		errorMsg = null;
		noticeMsg = null;

		try {
			const rec = await mic.stop();
			if (myScoreSeq !== scoreSeq || rec.cancelled) return;

			if (rec.noSpeech) {
				noticeMsg =
					rec.rawPeak < 0.015
						? 'Nem hallottam beszédet. Ellenőrizd a mikrofont, és beszélj kicsit hangosabban!'
						: 'Túl rövid volt a felvétel. Mondd ki nyugodtan a teljes szót, majd állítsd le!';
				return;
			}

			lastAudio = rec.audio;
			lowVolume = rec.lowVolumeWarning;
			clipping = rec.clipping;

			const scored = await scoreWithPhonemeCoach(rec.audio, currentWord, currentLang, {
				skipPreprocess: true,
				target
			});
			if (myScoreSeq !== scoreSeq) return;
			// A motor időnként üres szómezőt ad vissza: ilyenkor a gyakorolt kifejezést írjuk be helyette.
			result =
				scored.word?.trim() && scored.word !== 'undefined' ? scored : { ...scored, word: currentWord };
			selectedSegIndex = null;
		} catch (e) {
			if (myScoreSeq !== scoreSeq) return;
			if (isFatalCoachError(e)) {
				resetPhonemeCoach();
				coach = null;
				coachReady = false;
				initFailed = true;
			}
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült kiértékelni a kiejtést.';
		} finally {
			if (myScoreSeq === scoreSeq) {
				scoring = false;
			}
		}
	}

	async function toggleMic() {
		if (loading || scoring || initFailed || !coach || !mic) return;
		errorMsg = null;
		noticeMsg = null;

		if (!recording) {
			// A hangszóróból jövő példa vagy visszajátszás ne kerülhessen be a felvételbe.
			const seqAtStart = runSeq;
			stopAllAudio();
			try {
				await mic.start((sample) => scheduleLevel(sample.level));
				if (seqAtStart !== runSeq || !open) {
					mic.cancel();
					return;
				}
				recording = true;
				recordStartedAt = performance.now();
				recordElapsedMs = 0;
				recordTimer = setInterval(() => {
					const elapsed = performance.now() - recordStartedAt;
					recordElapsedMs = elapsed;
					if (elapsed >= MAX_RECORD_MS) {
						void finishAndScore();
					}
				}, 100);
			} catch (e) {
				if (seqAtStart !== runSeq || !open) return;
				stopRecordTimers();
				recording = false;
				errorMsg = formatMicErrorHu(e);
			}
			return;
		}

		await finishAndScore();
	}

	async function playReference() {
		if (!browser || !word.trim()) return;
		if (ttsBusy) {
			stopAllAudio();
			return;
		}
		cancelRecording();
		stopOwnAudioPlayback();
		mineSeq += 1;
		playingMine = false;
		errorMsg = null;

		const myTtsSeq = ++ttsSeq;
		ttsBusy = true;
		ttsPct = null;
		try {
			await speakWithPiper(word.trim(), speechLangForPhonemeLang(lang), {
				onProgress: (fraction) => {
					if (myTtsSeq !== ttsSeq) return;
					ttsPct = fraction < 1 ? Math.round(fraction * 100) : null;
				}
			});
		} catch (e) {
			if (myTtsSeq !== ttsSeq) return;
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült lejátszani a példát.';
		} finally {
			if (myTtsSeq === ttsSeq) {
				ttsBusy = false;
				ttsPct = null;
			}
		}
	}

	async function playMine() {
		if (!browser || !lastAudio) return;
		if (playingMine) {
			mineSeq += 1;
			stopOwnAudioPlayback();
			playingMine = false;
			return;
		}
		cancelRecording();
		ttsSeq += 1;
		stopPiperPlayback();
		ttsBusy = false;
		ttsPct = null;
		errorMsg = null;

		const myMineSeq = ++mineSeq;
		playingMine = true;
		try {
			await playOwnPcm16k(lastAudio, 1.0);
		} catch (e) {
			if (myMineSeq !== mineSeq) return;
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült visszajátszani a felvételt.';
		} finally {
			if (myMineSeq === mineSeq) {
				playingMine = false;
			}
		}
	}

	function toggleSegment(idx: number) {
		selectedSegIndex = selectedSegIndex === idx ? null : idx;
	}

	function onWindowKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
			return;
		}
		if (e.key === ' ' && !e.repeat) {
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
				return;
			}
			e.preventDefault();
			void toggleMic();
		}
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if open}
	<div use:portal class="fixed inset-0 z-[110] flex items-center justify-center px-4" role="presentation">
		<button
			type="button"
			tabindex="-1"
			aria-label="Bezárás"
			onclick={close}
			class="absolute inset-0 bg-ink-900/55 backdrop-blur-[2px] dark:bg-black/70"
		></button>

		<!-- 3/5 magasság magasabb kijelzőkön, kisebb képernyőkön olvasható minimummal. -->
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Kiejtés gyakorlás: {word}"
			class="anim-pop relative flex h-[60dvh] max-h-[86dvh] min-h-[min(480px,88dvh)] w-full max-w-[440px] flex-col overflow-hidden rounded-[28px] border border-stone-200 bg-white shadow-2xl dark:border-white/10 dark:bg-stone-900"
		>
			<div class="flex shrink-0 items-center justify-between border-b border-stone-100 px-5 py-3 dark:border-white/10">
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

			<div class="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-4 text-center" aria-live="polite">
				<div class="my-auto w-full">
					{#if result && segmentDetails.length > 0}
						<p class="font-display flex flex-wrap items-baseline justify-center text-[32px] leading-tight font-extrabold tracking-tight sm:text-[36px]">
							{#each segmentDetails as seg (`${seg.index}-${seg.text}`)}
								{@const line = stressLineFor(syllableIndexForPhone(seg.phoneIndices[0] ?? -1))}
								<span class="relative inline-block pb-1.5" title={line?.title}>
									<button
										type="button"
										onclick={() => toggleSegment(seg.index)}
										aria-pressed={selectedSegIndex === seg.index}
										aria-label="{seg.text}: {seg.statusLabel}, {seg.probPct}%"
										class={[
											'rounded-md px-0.5 transition focus-visible:ring-2 focus-visible:ring-brand-500/50 focus-visible:outline-none',
											segmentBtnClass(seg.color, selectedSegIndex === seg.index)
										]}
									>{seg.text}</button>
									{#if line}
										<span aria-hidden="true" class={['absolute right-0.5 bottom-0.5 left-0.5 h-[3px] rounded-full', line.cls]}></span>
									{/if}
								</span>
							{/each}
						</p>
						<p class="mt-1 text-[11px] font-medium text-stone-400 dark:text-stone-500">
							Koppints egy részre a részletekért
						</p>
					{:else if previewSegments.length > 0}
						<p class="font-display flex flex-wrap items-baseline justify-center text-[32px] leading-tight font-extrabold tracking-tight text-ink-900 sm:text-[36px] dark:text-white">
							{#each previewSegments as seg, i (`${i}-${seg.text}`)}
								{@const line = stressLineFor(syllableIndexForPhone(seg.phoneIndices[0] ?? -1))}
								<span class="relative inline-block pb-1.5" title={line?.title}>
									<span>{seg.text}</span>
									{#if line}
										<span aria-hidden="true" class={['absolute right-0 bottom-0.5 left-0 h-[3px] rounded-full', line.cls]}></span>
									{/if}
								</span>
							{/each}
						</p>
					{:else}
						<p class="font-display text-[32px] leading-tight font-extrabold tracking-tight text-balance text-ink-900 sm:text-[36px] dark:text-white">
							{word}
						</p>
					{/if}

					{#if ipaWithStress}
						<p class="mt-1 text-[14px] font-medium text-stone-400 dark:text-stone-500">
							/{ipaWithStress}/
						</p>
					{/if}

					<div class="mt-3 flex flex-wrap items-center justify-center gap-2">
						<button
							type="button"
							onclick={() => void playReference()}
							class={[
								'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold transition active:scale-95',
								ttsBusy
									? 'bg-brand-500/15 text-brand-700 hover:bg-brand-500/20 dark:text-brand-300'
									: 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-ink-900 dark:bg-white/10 dark:text-stone-200 dark:hover:bg-white/15 dark:hover:text-white'
							]}
						>
							{#if ttsBusy}
								{#if ttsPct !== null}
									<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
									<span class="tabular-nums">{ttsPct}%</span>
								{:else}
									<Square size={12} fill="currentColor" aria-hidden="true" />
									<span>Leállítás</span>
								{/if}
							{:else}
								<Volume2 size={15} aria-hidden="true" /> Hallgasd
							{/if}
						</button>

						{#if lastAudio}
							<button
								type="button"
								onclick={() => void playMine()}
								class={[
									'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold transition active:scale-95',
									playingMine
										? 'bg-brand-500/15 text-brand-700 hover:bg-brand-500/20 dark:text-brand-300'
										: 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-ink-900 dark:bg-white/10 dark:text-stone-200 dark:hover:bg-white/15 dark:hover:text-white'
								]}
							>
								{#if playingMine}
									<Square size={12} fill="currentColor" aria-hidden="true" />
									<span>Leállítás</span>
								{:else}
									<Play size={14} aria-hidden="true" /> Saját hang
								{/if}
							</button>
						{/if}
					</div>

					{#if selectedSeg}
						<div class="mt-3 rounded-xl border border-stone-200/80 bg-stone-50 px-3 py-2.5 text-left dark:border-white/10 dark:bg-white/5">
							<div class="flex flex-wrap items-center gap-1.5 text-[12px]">
								<span class={['font-extrabold', textColorClass(selectedSeg.color)]}>„{selectedSeg.text}”</span>
								<span class={['rounded-full px-2 py-0.5 text-[10px] font-extrabold', scoreBadgeClass(selectedSeg.color)]}>
									{selectedSeg.statusLabel} ({selectedSeg.probPct}%)
								</span>
								{#if selectedSeg.expectedIpa}
									<span class="ml-auto text-[11px] font-semibold text-stone-500 dark:text-stone-400">
										/{selectedSeg.expectedIpa}/{#if selectedSeg.heardIpa}
											{' -> '}<span class="text-red-600 dark:text-red-400">/{selectedSeg.heardIpa}/</span>
										{/if}
									</span>
								{/if}
							</div>
							{#if selectedSeg.tip}
								<p class="mt-1.5 text-[12px] leading-snug font-medium text-ink-600 dark:text-stone-300">
									{selectedSeg.tip}
								</p>
							{/if}
						</div>
					{/if}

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

					{#if oovWarnings.length > 0 && !recording}
						<p class="mt-3 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-left text-[11px] leading-snug font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
							<AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
							<span>{oovWarnings[0]}</span>
						</p>
					{/if}

					{#if result && summary}
						<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
							<span class={['inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[14px] font-extrabold tabular-nums', scoreBadgeClass(result.color)]}>
								<span>{summary.scorePct}%</span>
								<span class="font-bold opacity-85">· {summary.verdict}</span>
							</span>
							{#if result.stress.prob !== null}
								<span
									class={[
										'inline-flex items-center rounded-full px-3 py-1 text-[12px] font-bold tabular-nums',
										result.stress.issue
											? 'bg-red-500/15 text-red-700 dark:text-red-300'
											: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
									]}
								>
									Hangsúly: {Math.round(result.stress.prob * 100)}%{result.stress.issue ? ' (elcsúszott)' : ' ✓'}
								</span>
							{/if}
						</div>

						{#if summary.totalPhones > 0}
							<p class="mt-1.5 text-[11px] font-semibold text-stone-500 tabular-nums dark:text-stone-400">
								{summary.okPhones} / {summary.totalPhones} hang rendben
							</p>
						{/if}

						{#if lowVolume}
							<p class="mt-2.5 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
								<AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
								<span>Halk volt a felvétel - ez rontja a pontosságot. Beszélj közelebb a mikrofonhoz!</span>
							</p>
						{:else if clipping}
							<p class="mt-2.5 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
								<AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
								<span>Túl hangos volt a felvétel - lépj kicsit távolabb a mikrofontól!</span>
							</p>
						{/if}

						{#if result.stress.issue && result.stress.tipHu}
							<p class="mt-2 rounded-xl bg-red-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
								{sanitizeTipText(result.stress.tipHu)}
							</p>
						{/if}

						{#if visibleTips.length > 0}
							<ul class="mt-2.5 space-y-1.5 text-left">
								{#each visibleTips as tip (tip)}
									<li class="rounded-xl bg-stone-50 px-3 py-2 text-[12px] leading-snug font-medium text-ink-600 dark:bg-white/5 dark:text-stone-300">
										{tip}
									</li>
								{/each}
							</ul>
						{/if}
					{/if}

					{#if noticeMsg}
						<div role="status" class="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
							{noticeMsg}
						</div>
					{/if}

					{#if errorMsg}
						<div role="alert" class="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
							<p>{errorMsg}</p>
							{#if initFailed}
								<button
									type="button"
									onclick={() => void initForWord(word, lang)}
									class="mt-2 inline-flex items-center gap-1 rounded-full bg-red-600 px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-red-700 active:scale-95"
								>
									<RotateCcw size={12} aria-hidden="true" /> Újrapróbálkozás
								</button>
							{/if}
						</div>
					{/if}
				</div>
			</div>

			<div class="flex shrink-0 flex-col items-center border-t border-stone-100 px-5 pt-3 pb-4 dark:border-white/10">
				{#if recording}
					<div class="mb-2 flex h-5 items-center gap-2">
						<div class="flex h-4 items-center gap-0.5" aria-hidden="true">
							{#each BAR_WEIGHTS as w, i (i)}
								{@const h = Math.max(20, Math.min(100, Math.round(micLevel * w * 130)))}
								<span
									class="w-1 rounded-full bg-red-500 transition-[height] duration-75 motion-reduce:transition-none"
									style:height={`${h}%`}
								></span>
							{/each}
						</div>
						<span class="text-[11px] font-bold text-red-600 tabular-nums dark:text-red-400">
							{elapsedLabel}
						</span>
					</div>
				{/if}

				<button
					type="button"
					disabled={loading || scoring || initFailed || (!ready && !recording)}
					onclick={() => void toggleMic()}
					aria-label={recording ? 'Felvétel vége' : 'Felvétel kezdése'}
					class={[
						'grid size-16 place-items-center rounded-full text-white shadow-lg transition active:scale-95 disabled:opacity-45 motion-reduce:transition-none',
						recording
							? 'bg-red-500 shadow-red-500/35 hover:bg-red-600'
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
					{:else if result}
						Újra
					{:else}
						Kezdés
					{/if}
				</span>
			</div>
		</div>
	</div>
{/if}
