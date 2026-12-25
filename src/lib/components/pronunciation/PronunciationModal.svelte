<script lang="ts">
	import { browser } from '$app/environment';
	import { untrack } from 'svelte';
	import {
		AlertTriangle,
		Check,
		ChevronDown,
		LoaderCircle,
		Mic,
		Pause,
		Play,
		RotateCcw,
		Square,
		Volume2
	} from '@lucide/svelte';
	import type {
		CoachingResult,
		GraphemeSegment,
		Lang,
		LiveSession,
		LiveState,
		LoadProgress,
		PhonemeCoach,
		ScoreColor,
		StressResult,
		TargetSyllable,
		VadStream,
		WordCheckResult
	} from 'phoneme-engine';
	import { alignWordGraphemes } from 'phoneme-engine/core';
	import { portal } from '$lib/components/SubjectPicker.svelte';
	import Drawer from '$lib/components/Drawer.svelte';
	import {
		buildPrioritizedTips,
		buildPronunciationSummary,
		buildStressTips,
		buildWordDetails,
		formatIpaWithStress,
		sanitizeTipText,
		type WordDetail
	} from '$lib/pronunciation/feedback-utils';
	import {
		createStableMicRecorder,
		formatMicErrorHu,
		isMicPermissionError,
		type HandsFreePhase,
		type HandsFreeUtterance,
		type StableMicRecorder
	} from '$lib/pronunciation/mic-recorder';
	import {
		playOwnPcm16k,
		stopOwnAudioPlayback,
		type OwnAudioRange
	} from '$lib/pronunciation/own-audio-player';
	import {
		canUseLiveTracking,
		createVadStreamWithPhonemeCoach,
		ensurePhonemeLanguage,
		isFatalCoachError,
		isPhonemeLangLoaded,
		isSileroVadCached,
		preprocessAudioForScoring,
		resetPhonemeCoach,
		resolvePronunciationRecordMode,
		savePronunciationRecordMode,
		schedulePhonemeCoachRelease,
		scoreWithPhonemeCoach,
		startLiveWithPhonemeCoach,
		type PronunciationRecordMode
	} from '$lib/pronunciation/phoneme-coach';
	import { speakWithPiper, stopPiperPlayback } from '$lib/pronunciation/piper-tts';
	import { speechLangForPhonemeLang } from '$lib/pronunciation/piper-voices';
	import { loadSettings, type PronIpaMode } from '$lib/state/settings';

	interface Props {
		open: boolean;
		word: string;
		lang?: Lang;
		onClose: () => void;
	}

	const BASE_RECORD_MS = 8000;
	const MAX_SENTENCE_RECORD_MS = 30000;
	const AUTO_STOP_WORD_SILENCE_MS = 700;
	const AUTO_STOP_SENTENCE_SILENCE_MS = 1350;
	const AUTO_STOP_LIVE_DONE_SILENCE_MS = 700;
	const AUTO_STOP_MIN_RMS = 0.014;
	const AUTO_STOP_MAX_RMS = 0.05;
	const LIVE_SLOW_FEED_MS = 1200;
	const LIVE_HARD_SLOW_FEED_MS = 2000;
	const POST_SCORE_RESUME_MS = 900;
	const POST_PLAYBACK_RESUME_MS = 450;
	const FALSE_TRIGGER_WINDOW_MS = 25_000;
	const FALSE_TRIGGER_THRESHOLD = 3;
	const BAR_WEIGHTS = [0.55, 0.85, 1.0, 0.8, 0.5];

	let { open, word, lang = 'en', onClose }: Props = $props();

	let coach: PhonemeCoach | null = null;
	let mic: StableMicRecorder | null = null;
	let activeLive: LiveSession | null = null;
	let activeVad: VadStream | null = null;
	let liveFeedChain: Promise<void> = Promise.resolve();
	let liveSeq = 0;
	let recordSessionSeq = 0;
	let handsFreeSeq = 0;
	let vadFallbackToRms = false;
	let falseTriggerTimes: number[] = [];

	const initialSettings = loadSettings();
	let recordMode = $state<PronunciationRecordMode>(
		resolvePronunciationRecordMode(initialSettings.pronRecordMode)
	);
	let ipaMode = $state<PronIpaMode>(initialSettings.pronIpaMode);
	let allowLiveTracking = $state<boolean>(initialSettings.pronLiveTracking);
	let showStressBars = $state<boolean>(initialSettings.pronShowStressBars);
	let autoResumeAfterScore = $state<boolean>(initialSettings.pronAutoResume);
	let showHints = $state<boolean>(initialSettings.pronShowHints);

	let handsFreePhase = $state<HandsFreePhase>('idle');
	let handsFreePausedByUser = $state(false);
	let needsMicGesture = $state(false);
	let noisySuggestion = $state(false);
	let vadEngine = $state<'silero' | 'rms' | null>(null);
	let transientNotice = $state<string | null>(null);

	let loading = $state(false);
	let coachReady = $state(false);
	let loadProgress = $state<LoadProgress | null>(null);
	let wordCheck = $state.raw<WordCheckResult | null>(null);
	let startingMic = $state(false);
	let recording = $state(false);
	let scoring = $state(false);
	let result = $state.raw<CoachingResult | null>(null);
	let lastAudio = $state.raw<Float32Array | null>(null);
	let liveState = $state.raw<LiveState | null>(null);
	let selectedSegIndex = $state<number | null>(null);
	let stressDetailsOpen = $state(false);
	let lowVolume = $state(false);
	let clipping = $state(false);
	let noticeMsg = $state<string | null>(null);
	let errorMsg = $state<string | null>(null);
	let initFailed = $state(false);
	let ttsBusy = $state(false);
	let ttsPct = $state<number | null>(null);
	let playingMine = $state(false);
	let playingWordIdx = $state<number | null>(null);
	let micLevel = $state(0);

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
	let autoResumeTimer: ReturnType<typeof setTimeout> | null = null;
	let transientNoticeTimer: ReturnType<typeof setTimeout> | null = null;

	let ready = $derived(!loading && coachReady && !initFailed);
	let canClose = $derived(!scoring);
	let isAutoMode = $derived(recordMode === 'auto');
	let isListeningOrSpeaking = $derived(
		recording || handsFreePhase === 'listening' || handsFreePhase === 'speaking'
	);

	// A phoneme-engine natívan kezeli a teljes mondatokat (számokkal, kötőjelekkel, elíziókkal).
	let targetWords = $derived(wordCheck?.target.words ?? []);
	let isMultiWord = $derived(
		result ? (result.words?.length ?? 0) > 1 : targetWords.length > 1
	);
	let effectiveWordCount = $derived(
		Math.max(
			targetWords.length,
			result?.words?.length ?? 0,
			word.trim().split(/\s+/).filter(Boolean).length
		)
	);
	let maxRecordMs = $derived(
		effectiveWordCount <= 1
			? BASE_RECORD_MS
			: Math.min(MAX_SENTENCE_RECORD_MS, Math.max(BASE_RECORD_MS, effectiveWordCount * 1600 + 3000))
	);
	let wordFontClass = $derived(
		effectiveWordCount >= 4
			? 'text-[22px] leading-snug sm:text-[26px]'
			: effectiveWordCount >= 2
				? 'text-[26px] leading-snug sm:text-[30px]'
				: 'text-[32px] leading-tight sm:text-[36px]'
	);
	let ipaWithStress = $derived.by(() => {
		if (targetWords.length === 0) return wordCheck?.ipaPreview ?? null;
		if (targetWords.length > 1) {
			const parts = targetWords.map((w) => formatIpaWithStress(w.syllables, null)).filter(Boolean);
			return parts.length > 0 ? parts.join(' ') : (wordCheck?.ipaPreview ?? null);
		}
		return formatIpaWithStress(targetWords[0].syllables, wordCheck?.ipaPreview ?? null);
	});
	let showMainIpa = $derived(
		Boolean(ipaWithStress) && (ipaMode === 'always' || (ipaMode === 'word' && !isMultiWord))
	);

	interface PreviewWord {
		text: string;
		syllables: TargetSyllable[];
		segments: GraphemeSegment[];
		phoneOffset: number;
		stressedIndex: number;
	}

	// Szavankénti előnézet felvétel előtt, saját szótag-hangsúlycsíkkal minden több szótagú szónál.
	let previewWords = $derived.by<PreviewWord[]>(() => {
		if (!wordCheck || targetWords.length === 0) return [];
		let phoneOffset = 0;
		return targetWords.map((tw) => {
			const phones = tw.syllables.flatMap((s) =>
				s.phones.map((p) => ({ ipa: p.ipa, prob: 1, status: 'ok' as const }))
			);
			const rawSegs = phones.length > 0 ? alignWordGraphemes(tw.text, phones, lang) : [];
			const offset = phoneOffset;
			phoneOffset += phones.length;
			return {
				text: tw.text,
				syllables: tw.syllables,
				segments: rawSegs,
				phoneOffset: offset,
				stressedIndex: tw.syllables.findIndex((s) => s.stress === 1)
			};
		});
	});

	/** Melyik szón belüli szótaghoz tartozik a szón belüli fonémaindex. */
	function syllableIndexInWord(syllables: TargetSyllable[], localPhoneIndex: number): number {
		if (localPhoneIndex < 0 || syllables.length === 0) return -1;
		let acc = 0;
		for (let i = 0; i < syllables.length; i++) {
			acc += syllables[i].phones.length;
			if (localPhoneIndex < acc) return i;
		}
		return syllables.length - 1;
	}

	/** Szegmensek csoportosítása szótagonként, hogy a hangsúlycsík folytonos legyen. */
	function groupBySyllable<T>(
		items: T[],
		getSylIdx: (item: T) => number
	): Array<{ sylIdx: number; items: T[] }> {
		const groups: Array<{ sylIdx: number; items: T[] }> = [];
		for (const item of items) {
			const sylIdx = getSylIdx(item);
			const last = groups[groups.length - 1];
			if (last && last.sylIdx === sylIdx) {
				last.items.push(item);
			} else {
				groups.push({ sylIdx, items: [item] });
			}
		}
		return groups;
	}

	/**
	 * Szavankénti hangsúlycsík: felvétel előtt sárga a várt hangsúly helyén,
	 * jó hangsúlynál zöld, elcsúszásnál piros az érzékelt és sárga a várt helyen.
	 */
	function stressLineForWord(
		sylIdx: number,
		syllablesCount: number,
		expectedIdx: number,
		wordStress: StressResult | null,
		omitted = false
	): { cls: string; title: string } | null {
		if (!showStressBars || omitted || sylIdx < 0 || syllablesCount < 2 || expectedIdx < 0) {
			return null;
		}
		if (!wordStress) {
			return sylIdx === expectedIdx ? { cls: 'bg-amber-400', title: 'Ide esik a hangsúly' } : null;
		}
		const exp = wordStress.expectedStressedIndex ?? expectedIdx;
		const heard = wordStress.heardStressedIndex ?? null;
		if (!wordStress.issue) {
			return sylIdx === exp ? { cls: 'bg-emerald-500', title: 'A hangsúly helye jó' } : null;
		}
		if (sylIdx === exp) {
			return { cls: 'bg-amber-400', title: 'Ide esik a hangsúly' };
		}
		if (heard !== null && sylIdx === heard) {
			return { cls: 'bg-red-500', title: 'Itt érzékelte a hangsúlyt' };
		}
		return null;
	}

	let summary = $derived(result ? buildPronunciationSummary(result) : null);
	let wordDetails = $derived<WordDetail[]>(result ? buildWordDetails(result) : []);
	let segmentDetails = $derived(wordDetails.flatMap((w) => w.segments));
	let selectedSeg = $derived(
		selectedSegIndex !== null ? (segmentDetails[selectedSegIndex] ?? null) : null
	);
	let selectedWord = $derived(
		selectedSeg ? (wordDetails[selectedSeg.wordIndex] ?? null) : null
	);
	let selectedWordIpa = $derived.by(() => {
		if (!selectedWord) return null;
		const syls = targetWords[selectedWord.index]?.syllables ?? [];
		return syls.length > 0 ? formatIpaWithStress(syls, null) : null;
	});
	let stressTips = $derived(result ? buildStressTips(result) : []);
	let prioritizedTips = $derived(
		result ? buildPrioritizedTips(result, segmentDetails, 3, false, false) : []
	);
	// A szavak globális phone-offsetjei, hogy a result.words[i].segments globális phoneIndices-eit visszaalakítsuk lokálisra.
	let wordPhoneOffsets = $derived.by(() => {
		const offsets: number[] = [];
		let acc = 0;
		for (const tw of targetWords) {
			offsets.push(acc);
			acc += tw.syllables.reduce((n, s) => n + s.phones.length, 0);
		}
		return offsets;
	});
	// A leginformatívabb hangsúly-összegzés kiemelése.
	let stressBadge = $derived.by(() => {
		if (!result) return null;
		if (result.stress.prob === null && !result.stress.issue) return null;
		const issueWord = result.words?.find((w) => w.stress?.issue);
		if (issueWord) {
			return {
				issue: true,
				probPct: issueWord.stress.prob !== null ? Math.round(issueWord.stress.prob * 100) : null,
				pattern: issueWord.stress.pattern ?? null,
				wordText: isMultiWord ? issueWord.text : null
			};
		}
		return {
			issue: result.stress.issue,
			probPct: result.stress.prob !== null ? Math.round(result.stress.prob * 100) : null,
			pattern: result.stress.pattern ?? null,
			wordText: null
		};
	});
	let liveStumble = $derived(Boolean(recording && liveState && liveState.matchQuality < 0.45));

	function liveWordClass(status: string): string {
		if (status === 'active') return 'rounded-lg bg-brand-500/15 px-1 text-brand-700 ring-1 ring-brand-500/35 dark:text-brand-300';
		if (status === 'correct' || status === 'spoken') return 'text-ink-900 dark:text-white';
		return 'text-stone-400 dark:text-stone-500';
	}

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
		// Aláhúzást a hibás részek nem kapnak: az aláhúzott csík kizárólag a hangsúlyé.
		if (color === 'red') return `${base} hover:bg-red-500/10`;
		if (color === 'yellow') return `${base} hover:bg-amber-500/10`;
		return `${base} hover:bg-emerald-500/10`;
	}

	function scoreBadgeClass(color: ScoreColor): string {
		if (color === 'green') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
		if (color === 'yellow') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
		return 'bg-red-500/15 text-red-700 dark:text-red-300';
	}

	function isAllWordsDetected(state: LiveState | null): boolean {
		if (!state || state.words.length === 0) return false;
		return state.words.every((w) => w.status === 'spoken' || w.status === 'correct');
	}

	function clearAutoResumeTimer() {
		if (autoResumeTimer !== null) {
			clearTimeout(autoResumeTimer);
			autoResumeTimer = null;
		}
	}

	function clearTransientNotice() {
		if (transientNoticeTimer !== null) {
			clearTimeout(transientNoticeTimer);
			transientNoticeTimer = null;
		}
		transientNotice = null;
	}

	function showTransientNotice(msg: string, durationMs = 2600) {
		clearTransientNotice();
		transientNotice = msg;
		transientNoticeTimer = setTimeout(() => {
			transientNoticeTimer = null;
			transientNotice = null;
		}, durationMs);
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
	}

	function stopAllAudio() {
		ttsSeq += 1;
		mineSeq += 1;
		stopPiperPlayback();
		stopOwnAudioPlayback();
		ttsBusy = false;
		ttsPct = null;
		playingMine = false;
		playingWordIdx = null;
	}

	function cancelLiveSession() {
		liveSeq += 1;
		const sess = activeLive;
		activeLive = null;
		liveState = null;
		if (sess) {
			void liveFeedChain.finally(() => sess.cancel().catch(() => {}));
		}
	}

	function closeVadStream() {
		const vad = activeVad;
		activeVad = null;
		vadEngine = null;
		if (vad) {
			void vad.close().catch(() => {});
		}
	}

	function cancelRecording(keepVadStream = false) {
		recordSessionSeq += 1;
		handsFreeSeq += 1;
		clearAutoResumeTimer();
		stopRecordTimers();
		mic?.cancel();
		cancelLiveSession();
		if (!keepVadStream) {
			closeVadStream();
		}
		startingMic = false;
		recording = false;
		handsFreePhase = 'idle';
	}

	function clearFeedback() {
		result = null;
		selectedSegIndex = null;
		stressDetailsOpen = false;
		lowVolume = false;
		clipping = false;
		noticeMsg = null;
		clearTransientNotice();
		errorMsg = null;
	}

	function close() {
		if (!canClose) return;
		schedulePhonemeCoachRelease();
		runSeq += 1;
		scoreSeq += 1;
		stopAllAudio();
		clearTransientNotice();
		cancelRecording(false);
		mic?.dispose();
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

	function scheduleLevel(level: number) {
		pendingLevel = level;
		if (levelRaf) return;
		levelRaf = requestAnimationFrame(() => {
			levelRaf = 0;
			// Enyhe simítás: felfelé gyorsan, lefelé nyugodtan követi a hangot.
			micLevel = pendingLevel > micLevel ? pendingLevel : micLevel * 0.65 + pendingLevel * 0.35;
		});
	}

	function scheduleHandsFreeResume(delayMs: number, guardMs = 300) {
		clearAutoResumeTimer();
		if (!open || recordMode !== 'auto' || handsFreePausedByUser || initFailed) return;
		const expectedRun = runSeq;
		autoResumeTimer = setTimeout(() => {
			autoResumeTimer = null;
			if (
				expectedRun !== runSeq ||
				!open ||
				recordMode !== 'auto' ||
				handsFreePausedByUser ||
				scoring ||
				ttsBusy ||
				playingMine ||
				initFailed
			) {
				return;
			}
			if (mic?.isHandsFree) {
				void mic.resumeHandsFree(guardMs);
			} else {
				void startHandsFreeListening(expectedRun, false);
			}
		}, delayMs);
	}

	function registerFalseTrigger() {
		const now = performance.now();
		falseTriggerTimes = [...falseTriggerTimes.filter((t) => now - t <= FALSE_TRIGGER_WINDOW_MS), now];
		if (falseTriggerTimes.length >= FALSE_TRIGGER_THRESHOLD) {
			noisySuggestion = true;
		}
	}

	/**
	 * Kéz nélküli Silero VAD v5 figyelés indítása (650 ms pre-roll gyűrűpufferrel,
	 * automatikus RMS tartalékkal és élő mondatkövetéssel erős eszközökön).
	 */
	async function startHandsFreeListening(expectedRun = runSeq, fromUserGesture = false) {
		if (
			!browser ||
			!open ||
			recordMode !== 'auto' ||
			loading ||
			scoring ||
			initFailed ||
			!coach ||
			!mic
		) {
			return;
		}
		if (ttsBusy || playingMine) return;

		clearAutoResumeTimer();
		cancelLiveSession();
		const myHfSeq = ++handsFreeSeq;
		const useLive = allowLiveTracking && targetWords.length >= 2 && canUseLiveTracking();
		const currentPhrase = word.trim();
		const currentLang = lang;
		const currentTarget = wordCheck?.target;
		const limitMs = maxRecordMs;
		let slowFeedCount = 0;
		let liveStarting = false;

		handsFreePausedByUser = false;
		needsMicGesture = false;
		errorMsg = null;
		startingMic = true;

		try {
			if (!activeVad && !vadFallbackToRms) {
				// Csak akkor indítjuk a Silero VAD-ot, ha a felhasználó már külön letöltötte az AI beállításokban.
				const hasVad = await isSileroVadCached();
				if (hasVad) {
					try {
						activeVad = await createVadStreamWithPhonemeCoach({
							positiveSpeechThreshold: 0.5,
							negativeSpeechThreshold: 0.35,
							minSpeechMs: 96,
							minSilenceMs: 550
						});
						vadEngine = 'silero';
					} catch {
						vadEngine = 'rms';
					}
				} else {
					vadEngine = 'rms';
				}
			} else if (vadFallbackToRms) {
				vadEngine = 'rms';
			}

			if (myHfSeq !== handsFreeSeq || expectedRun !== runSeq || !open || recordMode !== 'auto') {
				startingMic = false;
				return;
			}

			await mic.startHandsFree({
				vad: activeVad,
				preRollMs: 650,
				minUtteranceSpeechMs: 150,
				maxSpeechMs: limitMs,
				idlePauseMs: 60_000,
				getAutoStopSilenceMs: () => {
					if (effectiveWordCount <= 1) return AUTO_STOP_WORD_SILENCE_MS;
					if (activeLive && isAllWordsDetected(liveState)) return AUTO_STOP_LIVE_DONE_SILENCE_MS;
					return AUTO_STOP_SENTENCE_SILENCE_MS;
				},
				onLevel: (sample) => {
					if (myHfSeq !== handsFreeSeq) return;
					scheduleLevel(sample.level);
				},
				onPhaseChange: (phase) => {
					if (myHfSeq !== handsFreeSeq) return;
					handsFreePhase = phase;
					recording = phase === 'speaking';
					if (phase !== 'speaking') {
						cancelLiveSession();
						liveStarting = false;
						slowFeedCount = 0;
					}
				},
				onSpeechStart: async (preRoll16k) => {
					if (myHfSeq !== handsFreeSeq || !useLive || liveStarting || activeLive) return;
					liveStarting = true;
					const speechLiveSeq = ++liveSeq;
					try {
						const sess = await startLiveWithPhonemeCoach(currentPhrase, currentLang, {
							target: currentTarget,
							intervalMs: 220,
							budget: 0.3,
							useVad: false
						});
						if (myHfSeq !== handsFreeSeq || speechLiveSeq !== liveSeq || handsFreePhase !== 'speaking') {
							void sess.cancel().catch(() => {});
							return;
						}
						activeLive = sess;
						liveState = sess.initialState;
						if (preRoll16k.length > 0) {
							const nextState = await sess.feed(preRoll16k);
							if (myHfSeq === handsFreeSeq && speechLiveSeq === liveSeq && activeLive === sess) {
								liveState = nextState;
							}
						}
					} catch {
						// Ha az élő követés nem indul el, a végső pontozás ugyanúgy lefut.
					} finally {
						liveStarting = false;
					}
				},
				onSpeechChunk: async (chunk16k) => {
					if (myHfSeq !== handsFreeSeq || !activeLive) return;
					const sess = activeLive;
					const t0 = performance.now();
					try {
						const nextState = await sess.feed(chunk16k);
						const tookMs = performance.now() - t0;
						if (myHfSeq !== handsFreeSeq || activeLive !== sess) return;
						liveState = nextState;
						if (tookMs >= LIVE_SLOW_FEED_MS) slowFeedCount += 1;
						else slowFeedCount = 0;
						if (tookMs >= LIVE_HARD_SLOW_FEED_MS || slowFeedCount >= 2) {
							cancelLiveSession();
						}
					} catch {
						// Átmeneti élő követési hiba nem szakítja meg a felvételt.
					}
				},
				onUtterance: (utterance) => {
					if (myHfSeq !== handsFreeSeq || expectedRun !== runSeq) return;
					void scoreHandsFreeUtterance(utterance, expectedRun);
				},
				onFalseTrigger: () => {
					if (myHfSeq !== handsFreeSeq) return;
					cancelLiveSession();
					registerFalseTrigger();
				},
				onVadFallback: (reason) => {
					if (myHfSeq !== handsFreeSeq) return;
					vadEngine = 'rms';
					if (reason === 'slow') {
						vadFallbackToRms = true;
						const vad = activeVad;
						activeVad = null;
						if (vad) void vad.close().catch(() => {});
					}
				},
				onIdlePause: () => {
					if (myHfSeq !== handsFreeSeq) return;
					stopRecordTimers();
					cancelLiveSession();
					recording = false;
					handsFreePhase = 'paused';
					handsFreePausedByUser = true;
				},
				onStreamEnded: () => {
					if (myHfSeq !== handsFreeSeq) return;
					stopRecordTimers();
					cancelLiveSession();
					recording = false;
					handsFreePhase = 'paused';
					handsFreePausedByUser = true;
				}
			});

			if (myHfSeq !== handsFreeSeq || expectedRun !== runSeq || !open || recordMode !== 'auto') {
				mic.cancel();
				startingMic = false;
				return;
			}
			startingMic = false;
		} catch (e) {
			if (myHfSeq !== handsFreeSeq || expectedRun !== runSeq || !open) return;
			startingMic = false;
			recording = false;
			handsFreePhase = 'idle';
			if (!fromUserGesture && isMicPermissionError(e)) {
				// Első nyitáskor felhasználói koppintásra lehet szükség a mikrofon engedélyezéséhez.
				needsMicGesture = true;
				errorMsg = null;
				return;
			}
			needsMicGesture = isMicPermissionError(e);
			errorMsg = formatMicErrorHu(e);
		}
	}

	async function scoreHandsFreeUtterance(utterance: HandsFreeUtterance, expectedRun: number) {
		if (scoring || !coach || !mic || expectedRun !== runSeq) return;
		const myScoreSeq = ++scoreSeq;
		const currentWord = word.trim();
		const currentLang = lang;
		const target = wordCheck?.target;

		clearAutoResumeTimer();
		cancelLiveSession();
		recording = false;
		scoring = true;
		errorMsg = null;
		noticeMsg = null;

		try {
			await mic.flushPending();
			if (myScoreSeq !== scoreSeq || expectedRun !== runSeq) return;

			const prepared = await preprocessAudioForScoring(utterance.rawPcm16k, {
				useSilero: vadEngine === 'silero' && !vadFallbackToRms
			});
			if (myScoreSeq !== scoreSeq || expectedRun !== runSeq) return;

			if (prepared.noSpeech) {
				registerFalseTrigger();
				const msg =
					prepared.rawPeak < 0.015
						? 'Nem hallottam beszédet'
						: effectiveWordCount > 1
							? 'Túl rövid volt a mondat'
							: 'Túl rövid volt a szó';
				if (result && autoResumeAfterScore) {
					showTransientNotice(msg, 3500);
				} else {
					noticeMsg =
						prepared.rawPeak < 0.015
							? 'Nem hallottam beszédet. Beszélj kicsit közelebb a mikrofonhoz!'
							: effectiveWordCount > 1
								? 'Túl rövid volt a megszólalás. Mondd ki nyugodtan a teljes mondatot!'
								: 'Túl rövid volt a megszólalás. Mondd ki nyugodtan a teljes szót!';
				}
				return;
			}
			clearTransientNotice();

			lastAudio = prepared.audio;
			lowVolume = prepared.lowVolumeWarning;
			clipping = prepared.clipping || utterance.clipping;
			falseTriggerTimes = [];

			const scored = await scoreWithPhonemeCoach(prepared.audio, currentWord, currentLang, {
				skipPreprocess: true,
				target
			});
			if (myScoreSeq !== scoreSeq || expectedRun !== runSeq) return;
			// A motor időnként üres szómezőt ad vissza: ilyenkor a gyakorolt kifejezést írjuk be helyette.
			result =
				scored.word?.trim() && scored.word !== 'undefined'
					? scored
					: { ...scored, word: currentWord };
			selectedSegIndex = null;
			stressDetailsOpen = false;
		} catch (e) {
			if (myScoreSeq !== scoreSeq || expectedRun !== runSeq) return;
			if (isFatalCoachError(e)) {
				resetPhonemeCoach();
				closeVadStream();
				coach = null;
				coachReady = false;
				initFailed = true;
			}
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült kiértékelni a kiejtést.';
		} finally {
			if (myScoreSeq === scoreSeq) {
				scoring = false;
				if (
					expectedRun === runSeq &&
					open &&
					recordMode === 'auto' &&
					!initFailed &&
					!handsFreePausedByUser &&
					!ttsBusy &&
					!playingMine
				) {
					if (autoResumeAfterScore || !result) {
						scheduleHandsFreeResume(POST_SCORE_RESUME_MS, 250);
					} else {
						handsFreePausedByUser = true;
						handsFreePhase = 'paused';
					}
				}
			}
		}
	}

	async function pauseHandsFreeByUser() {
		handsFreePausedByUser = true;
		clearAutoResumeTimer();
		cancelLiveSession();
		recording = false;
		if (mic?.isHandsFree) {
			await mic.pauseHandsFree();
		}
		mic?.cancel();
		stopRecordTimers();
		handsFreePhase = 'paused';
	}

	async function resumeHandsFreeByUser() {
		handsFreePausedByUser = false;
		needsMicGesture = false;
		noisySuggestion = false;
		falseTriggerTimes = [];
		errorMsg = null;
		noticeMsg = null;
		stopAllAudio();
		if (mic?.isHandsFree) {
			await mic.resumeHandsFree(150);
		} else {
			await startHandsFreeListening(runSeq, true);
		}
	}

	function switchRecordMode(next: PronunciationRecordMode) {
		if (scoring || recordMode === next) return;
		recordMode = next;
		savePronunciationRecordMode(next);
		noisySuggestion = false;
		needsMicGesture = false;
		handsFreePausedByUser = false;
		falseTriggerTimes = [];
		errorMsg = null;
		noticeMsg = null;

		cancelRecording(false);
		if (next === 'auto' && ready && open) {
			void startHandsFreeListening(runSeq, true);
		}
	}

	async function initForWord(targetWord: string, targetLang: Lang) {
		if (!browser || !targetWord.trim()) return;
		const seq = ++runSeq;
		scoreSeq += 1;
		stopAllAudio();
		cancelRecording(true);
		clearFeedback();
		lastAudio = null;
		wordCheck = null;
		initFailed = false;
		coachReady = false;
		needsMicGesture = false;
		handsFreePausedByUser = false;
		noisySuggestion = false;
		falseTriggerTimes = [];
		lastProgressAt = 0;
		lastProgressPct = -1;
		lastProgressPhase = '';

		const fresh = loadSettings();
		recordMode = resolvePronunciationRecordMode(fresh.pronRecordMode);
		ipaMode = fresh.pronIpaMode;
		allowLiveTracking = fresh.pronLiveTracking;
		showStressBars = fresh.pronShowStressBars;
		autoResumeAfterScore = fresh.pronAutoResume;
		showHints = fresh.pronShowHints;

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
			const phrase = targetWord.trim();
			const checked = await loadedCoach.checkWord(phrase, targetLang);
			if (seq !== runSeq) return;
			wordCheck = checked;
			coachReady = true;
			loading = false;
			loadProgress = null;

			if (recordMode === 'auto' && open) {
				void startHandsFreeListening(seq, false);
			}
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
				clearTransientNotice();
				cancelRecording(false);
				mic?.dispose();
				return;
			}
			void initForWord(targetWord, targetLang);
		});
	});

	async function finishAndScoreManual() {
		if (!recording || scoring || !coach || !mic) return;
		const myScoreSeq = ++scoreSeq;
		const currentWord = word.trim();
		const currentLang = lang;
		const target = wordCheck?.target;
		const liveToStop = activeLive;
		const pendingFeed = liveFeedChain;
		activeLive = null;
		liveState = null;
		liveSeq += 1;
		recordSessionSeq += 1;

		recording = false;
		stopRecordTimers();
		scoring = true;
		errorMsg = null;
		noticeMsg = null;

		try {
			const rec = await mic.stop({ skipTrim: true });
			await pendingFeed.catch(() => {});
			if (liveToStop) {
				await liveToStop.cancel().catch(() => {});
			}
			if (myScoreSeq !== scoreSeq || rec.cancelled) return;

			const hasVad = await isSileroVadCached();
			const prepared = await preprocessAudioForScoring(rec.audio, {
				useSilero: hasVad && !vadFallbackToRms
			});
			if (myScoreSeq !== scoreSeq) return;

			if (prepared.noSpeech) {
				noticeMsg =
					prepared.rawPeak < 0.015
						? 'Nem hallottam beszédet. Ellenőrizd a mikrofont, és beszélj kicsit hangosabban!'
						: effectiveWordCount > 1
							? 'Túl rövid volt a felvétel. Mondd ki nyugodtan a teljes mondatot, majd állítsd le!'
							: 'Túl rövid volt a felvétel. Mondd ki nyugodtan a teljes szót, majd állítsd le!';
				return;
			}

			lastAudio = prepared.audio;
			lowVolume = prepared.lowVolumeWarning;
			clipping = prepared.clipping;

			const scored = await scoreWithPhonemeCoach(prepared.audio, currentWord, currentLang, {
				skipPreprocess: true,
				target
			});
			if (myScoreSeq !== scoreSeq) return;
			result =
				scored.word?.trim() && scored.word !== 'undefined'
					? scored
					: { ...scored, word: currentWord };
			selectedSegIndex = null;
			stressDetailsOpen = false;
		} catch (e) {
			if (myScoreSeq !== scoreSeq) return;
			if (isFatalCoachError(e)) {
				resetPhonemeCoach();
				closeVadStream();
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

	async function toggleManualMic() {
		if (loading || scoring || startingMic || initFailed || !coach || !mic) return;
		errorMsg = null;
		noticeMsg = null;

		if (!recording) {
			const seqAtStart = runSeq;
			const useLive = allowLiveTracking && targetWords.length >= 2 && canUseLiveTracking();
			const myLiveSeq = ++liveSeq;
			const myRecordSeq = ++recordSessionSeq;
			const currentPhrase = word.trim();
			const currentLang = lang;
			const currentTarget = wordCheck?.target;
			const limitMs = maxRecordMs;
			let autoStopTriggered = false;
			let silenceMs = 0;
			let noiseFloor = 0.006;
			let slowFeedCount = 0;

			stopAllAudio();
			liveFeedChain = Promise.resolve();
			liveState = null;
			startingMic = true;

			const triggerAutoStop = () => {
				if (autoStopTriggered || !recording || myRecordSeq !== recordSessionSeq) return;
				autoStopTriggered = true;
				void finishAndScoreManual();
			};

			const handleLevelAndAutoStop = (sample: {
				level: number;
				rms: number;
				chunkMs: number;
			}) => {
				scheduleLevel(sample.level);
				if (autoStopTriggered || !recording || myRecordSeq !== recordSessionSeq) return;

				if (sample.rms < 0.025) {
					noiseFloor = noiseFloor * 0.9 + sample.rms * 0.1;
				}
				if (!activeLive || !isAllWordsDetected(liveState)) {
					silenceMs = 0;
					return;
				}
				const speechThr = Math.min(AUTO_STOP_MAX_RMS, Math.max(AUTO_STOP_MIN_RMS, noiseFloor * 2.5));
				if (sample.rms >= speechThr) {
					silenceMs = 0;
					return;
				}
				silenceMs += sample.chunkMs;
				if (silenceMs >= AUTO_STOP_LIVE_DONE_SILENCE_MS) {
					triggerAutoStop();
				}
			};

			try {
				await mic.start({
					onLevel: handleLevelAndAutoStop,
					onChunk: useLive
						? (chunk16k) => {
								if (myLiveSeq !== liveSeq || !activeLive) return;
								const sess = activeLive;
								liveFeedChain = liveFeedChain.then(async () => {
									if (myLiveSeq !== liveSeq || activeLive !== sess) return;
									const t0 = performance.now();
									try {
										const nextState = await sess.feed(chunk16k);
										const tookMs = performance.now() - t0;
										if (myLiveSeq !== liveSeq || activeLive !== sess) return;
										liveState = nextState;
										if (tookMs >= LIVE_SLOW_FEED_MS) slowFeedCount += 1;
										else slowFeedCount = 0;
										if (tookMs >= LIVE_HARD_SLOW_FEED_MS || slowFeedCount >= 2) {
											cancelLiveSession();
										}
									} catch {
										// Átmeneti élő követési hiba nem szakítja meg a felvételt.
									}
								});
							}
						: undefined
				});
				if (seqAtStart !== runSeq || !open) {
					mic.cancel();
					startingMic = false;
					return;
				}
				startingMic = false;
				recording = true;
				recordStartedAt = performance.now();
				recordTimer = setInterval(() => {
					if (performance.now() - recordStartedAt >= limitMs) {
						triggerAutoStop();
					}
				}, 100);

				if (useLive) {
					void startLiveWithPhonemeCoach(currentPhrase, currentLang, {
						target: currentTarget,
						intervalMs: 220,
						budget: 0.3
					})
						.then((sess) => {
							if (myLiveSeq !== liveSeq || !recording || !open) {
								void sess.cancel().catch(() => {});
								return;
							}
							activeLive = sess;
							liveState = sess.initialState;
						})
						.catch(() => {
							// Ha az élő követés nem indul el, a normál pontozás ugyanúgy lefut a végén.
						});
				}
			} catch (e) {
				if (seqAtStart !== runSeq || !open) return;
				startingMic = false;
				stopRecordTimers();
				cancelLiveSession();
				recording = false;
				errorMsg = formatMicErrorHu(e);
			}
			return;
		}

		await finishAndScoreManual();
	}

	async function pauseMicForPlayback() {
		clearAutoResumeTimer();
		if (recordMode === 'auto' && mic?.isHandsFree) {
			cancelLiveSession();
			recording = false;
			await mic.pauseHandsFree();
		} else {
			cancelRecording(true);
		}
	}

	async function playReference() {
		if (!browser || !word.trim()) return;
		if (ttsBusy) {
			stopAllAudio();
			if (recordMode === 'auto' && !handsFreePausedByUser && !scoring) {
				scheduleHandsFreeResume(POST_PLAYBACK_RESUME_MS, 250);
			}
			return;
		}
		await pauseMicForPlayback();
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
				if (open && recordMode === 'auto' && !handsFreePausedByUser && !scoring && !playingMine) {
					scheduleHandsFreeResume(POST_PLAYBACK_RESUME_MS, 300);
				}
			}
		}
	}

	async function playMine(range?: OwnAudioRange, wordIdx: number | null = null) {
		if (!browser || !lastAudio) return;
		if (playingMine && playingWordIdx === wordIdx) {
			mineSeq += 1;
			stopOwnAudioPlayback();
			playingMine = false;
			playingWordIdx = null;
			if (recordMode === 'auto' && !handsFreePausedByUser && !scoring) {
				scheduleHandsFreeResume(POST_PLAYBACK_RESUME_MS, 250);
			}
			return;
		}
		await pauseMicForPlayback();
		ttsSeq += 1;
		stopPiperPlayback();
		ttsBusy = false;
		ttsPct = null;
		errorMsg = null;

		const myMineSeq = ++mineSeq;
		playingMine = true;
		playingWordIdx = wordIdx;
		try {
			await playOwnPcm16k(lastAudio, 1.0, range);
		} catch (e) {
			if (myMineSeq !== mineSeq) return;
			errorMsg = e instanceof Error ? e.message : 'Nem sikerült visszajátszani a felvételt.';
		} finally {
			if (myMineSeq === mineSeq) {
				playingMine = false;
				playingWordIdx = null;
				if (open && recordMode === 'auto' && !handsFreePausedByUser && !scoring && !ttsBusy) {
					scheduleHandsFreeResume(POST_PLAYBACK_RESUME_MS, 300);
				}
			}
		}
	}

	function toggleSegment(idx: number) {
		stressDetailsOpen = false;
		selectedSegIndex = selectedSegIndex === idx ? null : idx;
	}

	function toggleStressDetails() {
		selectedSegIndex = null;
		stressDetailsOpen = !stressDetailsOpen;
	}

	function onVisibilityChange() {
		if (!open || !browser) return;
		if (document.hidden && recordMode === 'auto' && mic?.isHandsFree) {
			void pauseHandsFreeByUser();
		}
	}

	// Az Escape kezelését a Drawer végzi (a canClose-on keresztül a pontozás ideje alatt nem zárható).
	function onWindowKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === ' ' && !e.repeat) {
			const t = e.target as HTMLElement | null;
			if (
				t &&
				(t.tagName === 'BUTTON' ||
					t.tagName === 'A' ||
					t.tagName === 'INPUT' ||
					t.tagName === 'TEXTAREA')
			) {
				return;
			}
			e.preventDefault();
			if (recordMode === 'manual') {
				void toggleManualMic();
			} else if (handsFreePhase === 'speaking') {
				void mic?.forceFinishUtterance();
			} else if (handsFreePausedByUser || needsMicGesture) {
				void resumeHandsFreeByUser();
			}
		}
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />
<svelte:document onvisibilitychange={onVisibilityChange} />

<!-- A kiejtésgyakorló Drawer, mint a többi felugró; portálba téve, hogy a kvízablak (z-80) felett is megnyíljon. -->
<div use:portal class="relative z-[110]">
	<Drawer
		{open}
		label="Kiejtés gyakorlás: {word}"
		title="Kiejtés gyakorlás"
		onClose={close}
		canClose={() => canClose}
	>
		{#snippet actions()}
			<div
				role="group"
				aria-label="Felvételi mód"
				class="inline-flex shrink-0 items-center rounded-full bg-stone-100 p-0.5 text-[11px] font-extrabold dark:bg-white/10"
			>
				<button
					type="button"
					disabled={scoring}
					aria-pressed={isAutoMode}
					onclick={() => switchRecordMode('auto')}
					class={[
						'rounded-full px-2.5 py-1 transition disabled:opacity-50',
						isAutoMode
							? 'bg-white text-ink-900 shadow-xs dark:bg-stone-800 dark:text-white'
							: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
					]}
				>
					Auto
				</button>
				<button
					type="button"
					disabled={scoring}
					aria-pressed={!isAutoMode}
					onclick={() => switchRecordMode('manual')}
					class={[
						'rounded-full px-2.5 py-1 transition disabled:opacity-50',
						!isAutoMode
							? 'bg-white text-ink-900 shadow-xs dark:bg-stone-800 dark:text-white'
							: 'text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
					]}
				>
					Kézi
				</button>
			</div>
		{/snippet}

		<div class="relative flex flex-col">
			<div class="flex flex-col overflow-y-auto text-center" aria-live="polite">
				<div class={['m-auto w-full pt-2', isAutoMode ? 'pb-24' : 'pb-28']}>
					{#if recording && liveState && liveState.words.length > 1}
						<div class={['font-display flex flex-wrap items-baseline justify-center gap-x-2.5 gap-y-1.5 font-extrabold tracking-tight', wordFontClass]}>
							{#each liveState.words as lw, wi (`live-${wi}-${lw.text}`)}
								{@const pw = previewWords.length === liveState.words.length ? previewWords[wi] : null}
								<span
									class={[
										'inline-flex flex-nowrap items-baseline whitespace-nowrap transition-colors duration-150',
										liveWordClass(lw.status)
									]}
								>
									{#if pw && pw.segments.length > 0}
										{@const groups = groupBySyllable(pw.segments, (s) => syllableIndexInWord(pw.syllables, s.phoneIndices[0] ?? -1))}
										{#each groups as grp, gi (`live-${wi}-syl-${gi}-${grp.sylIdx}`)}
											{@const line = stressLineForWord(grp.sylIdx, pw.syllables.length, pw.stressedIndex, null)}
											<span class="relative inline-flex flex-nowrap items-baseline pb-1.5" title={line?.title}>
												{#each grp.items as seg, si (`live-${wi}-${gi}-${si}-${seg.text}`)}
													<span>{seg.text}</span>
												{/each}
												{#if line}
													<span aria-hidden="true" class={['absolute right-0.5 bottom-0.5 left-0.5 h-[3px] rounded-full', line.cls]}></span>
												{/if}
											</span>
										{/each}
									{:else}
										<span class="pb-1.5">{lw.text}</span>
									{/if}
								</span>
							{/each}
						</div>
						{#if liveStumble}
							<p class="mt-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
								Elakadtál? Semmi gond, mondd tovább nyugodtan!
							</p>
						{:else if showHints}
							<p class="mt-1.5 text-[11px] font-semibold text-stone-400 dark:text-stone-500">
								Élő követés aktív: olvasd fel a mondatot
							</p>
						{/if}
					{:else if result && wordDetails.length > 0}
						<div class={['font-display flex flex-wrap items-baseline justify-center gap-x-2.5 gap-y-1.5 font-extrabold tracking-tight', wordFontClass]}>
							{#each wordDetails as wd (`word-${wd.index}-${wd.text}`)}
								{@const twSyls = targetWords[wd.index]?.syllables ?? []}
								{@const phoneBase = wordPhoneOffsets[wd.index] ?? 0}
								{@const expectedIdx = twSyls.findIndex((s) => s.stress === 1)}
								{@const groups = groupBySyllable(wd.segments, (s) => syllableIndexInWord(twSyls, s.phoneIndices.length > 0 ? s.phoneIndices[0] - phoneBase : -1))}
								<span
									class={[
										'inline-flex flex-nowrap items-baseline whitespace-nowrap',
										wd.omitted ? 'rounded-lg bg-red-500/10 px-1 line-through decoration-red-500/70 decoration-2' : ''
									]}
									title={wd.omitted ? 'Ez a szó kimaradt a mondatból' : `${wd.text}: ${wd.scorePct}%`}
								>
									{#each groups as grp, gi (`word-${wd.index}-syl-${gi}-${grp.sylIdx}`)}
										{@const line = stressLineForWord(grp.sylIdx, twSyls.length, expectedIdx, wd.stress, wd.omitted)}
										<span class="relative inline-flex flex-nowrap items-baseline pb-1.5" title={line?.title}>
											{#each grp.items as seg (`${seg.index}-${seg.text}`)}
												<button
													type="button"
													onclick={() => toggleSegment(seg.index)}
													aria-pressed={selectedSegIndex === seg.index}
													aria-label="{wd.text} - {seg.text}: {seg.statusLabel}, {seg.probPct}%"
													class={[
														'rounded-md px-0.5 transition focus-visible:ring-2 focus-visible:ring-brand-500/50 focus-visible:outline-none',
														segmentBtnClass(seg.color, selectedSegIndex === seg.index)
													]}
												>{seg.text}</button>
											{/each}
											{#if line}
												<span aria-hidden="true" class={['absolute right-0.5 bottom-0.5 left-0.5 h-[3px] rounded-full', line.cls]}></span>
											{/if}
										</span>
									{/each}
								</span>
							{/each}
						</div>
						{#if showHints}
							<p class="mt-1 text-[11px] font-medium text-stone-400 dark:text-stone-500">
								Koppints egy részre a részletekért
							</p>
						{/if}
					{:else if previewWords.length > 0}
						<div class={['font-display flex flex-wrap items-baseline justify-center gap-x-2.5 gap-y-1.5 font-extrabold tracking-tight text-ink-900 dark:text-white', wordFontClass]}>
							{#each previewWords as pw, wi (`prev-${wi}-${pw.text}`)}
								<span class="inline-flex flex-nowrap items-baseline whitespace-nowrap">
									{#if pw.segments.length > 0}
										{@const groups = groupBySyllable(pw.segments, (s) => syllableIndexInWord(pw.syllables, s.phoneIndices[0] ?? -1))}
										{#each groups as grp, gi (`prev-${wi}-syl-${gi}-${grp.sylIdx}`)}
											{@const line = stressLineForWord(grp.sylIdx, pw.syllables.length, pw.stressedIndex, null)}
											<span class="relative inline-flex flex-nowrap items-baseline pb-1.5" title={line?.title}>
												{#each grp.items as seg, si (`${wi}-${gi}-${si}-${seg.text}`)}
													<span>{seg.text}</span>
												{/each}
												{#if line}
													<span aria-hidden="true" class={['absolute right-0.5 bottom-0.5 left-0.5 h-[3px] rounded-full', line.cls]}></span>
												{/if}
											</span>
										{/each}
									{:else}
										<span class="pb-1.5">{pw.text}</span>
									{/if}
								</span>
							{/each}
						</div>
					{:else}
						<p class={['font-display font-extrabold tracking-tight text-balance text-ink-900 dark:text-white', wordFontClass]}>
							{word}
						</p>
					{/if}

					{#if showMainIpa && ipaWithStress}
						<p class="mt-1 text-[14px] font-medium text-stone-400 dark:text-stone-500">
							/{ipaWithStress}/
						</p>
					{/if}

					{#if result && summary}
						<div class="mt-3 flex flex-wrap items-center justify-center gap-2">
							<span
								title={summary.verdict}
								class={['inline-flex items-center rounded-full px-3 py-1 text-[14px] font-extrabold tabular-nums', scoreBadgeClass(result.color)]}
							>
								{summary.scorePct}%
							</span>
							{#if summary.omittedWordCount > 0}
								<span class="inline-flex items-center rounded-full bg-red-500/15 px-3 py-1 text-[12px] font-bold text-red-700 tabular-nums dark:text-red-300">
									Kimaradt: {summary.omittedWordCount} szó
								</span>
							{/if}
							{#if stressBadge?.issue}
								{#if stressTips.length > 0}
									<button
										type="button"
										onclick={toggleStressDetails}
										aria-expanded={stressDetailsOpen}
										class={[
											'inline-flex items-center gap-1 rounded-full bg-red-500/15 px-3 py-1 text-[12px] font-bold text-red-700 tabular-nums transition hover:bg-red-500/25 active:scale-95 dark:text-red-300',
											stressDetailsOpen ? 'ring-2 ring-red-500/40' : ''
										]}
									>
										<span>
											Hangsúly: {stressTips.length > 1 ? `${stressTips.length} hiba` : (stressBadge.pattern ?? 'elcsúszott')}
										</span>
										<ChevronDown
											size={13}
											class={['transition-transform duration-150', stressDetailsOpen ? 'rotate-180' : '']}
											aria-hidden="true"
										/>
									</button>
								{:else}
									<span class="inline-flex items-center rounded-full bg-red-500/15 px-3 py-1 text-[12px] font-bold text-red-700 tabular-nums dark:text-red-300">
										Hangsúly: {stressBadge.pattern ?? 'elcsúszott'}
									</span>
								{/if}
							{/if}
						</div>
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
								{#if playingMine && playingWordIdx === null}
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
							{#if selectedWord && isMultiWord}
								<div class="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-2 text-[11px] dark:border-white/10">
									<span class="font-semibold text-stone-500 dark:text-stone-400">
										Szó: <strong class="text-ink-900 dark:text-white">{selectedWord.text}</strong>
										{#if selectedWordIpa && !showMainIpa}
											{' '}<span class="text-stone-400 dark:text-stone-500">/{selectedWordIpa}/</span>
										{/if}
										· {selectedWord.scorePct}%
										{#if selectedWord.stress.issue && selectedWord.stress.pattern}
											· <span class="text-red-600 dark:text-red-400">Hangsúly: {selectedWord.stress.pattern}</span>
										{/if}
									</span>
									{#if lastAudio && !selectedWord.omitted && selectedWord.end > selectedWord.start}
										<button
											type="button"
											onclick={() => void playMine({ startS: selectedWord.start, endS: selectedWord.end }, selectedWord.index)}
											class="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 font-bold text-ink-900 ring-1 ring-stone-200 transition hover:bg-stone-100 active:scale-95 dark:bg-white/10 dark:text-white dark:ring-white/15 dark:hover:bg-white/15"
										>
											{#if playingMine && playingWordIdx === selectedWord.index}
												<Square size={10} fill="currentColor" aria-hidden="true" /> Leállítás
											{:else}
												<Play size={11} aria-hidden="true" /> Szó visszahallgatása
											{/if}
										</button>
									{/if}
								</div>
							{:else if selectedWord && selectedWord.stress.issue && selectedWord.stress.tipHu}
								<p class="mt-1.5 border-t border-stone-200/70 pt-1.5 text-[11px] leading-snug font-semibold text-amber-700 dark:border-white/10 dark:text-amber-300">
									{sanitizeTipText(selectedWord.stress.tipHu)}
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

					{#if result && summary}
						{#if stressDetailsOpen && stressTips.length > 0}
							<ul class="mt-3 space-y-1.5 rounded-xl border border-red-200/80 bg-red-50/70 px-3 py-2.5 text-left text-[12px] leading-snug font-medium text-red-800 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-200">
								{#each stressTips as tip (tip)}
									<li>{tip}</li>
								{/each}
							</ul>
						{:else if !selectedSeg && prioritizedTips.length > 0 && (isMultiWord || result.geminate.some((g) => g.status !== 'ok'))}
							<ul class="mt-3 space-y-1.5 rounded-xl border border-stone-200/80 bg-stone-50 px-3 py-2.5 text-left text-[12px] leading-snug font-medium text-ink-600 dark:border-white/10 dark:bg-white/5 dark:text-stone-300">
								{#each prioritizedTips as tip (tip)}
									<li>{tip}</li>
								{/each}
							</ul>
						{/if}

						{#if !noticeMsg && !transientNotice && lowVolume}
							<p class="mt-2.5 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
								<AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
								<span>Halk volt a felvétel - ez rontja a pontosságot. Beszélj közelebb a mikrofonhoz!</span>
							</p>
						{:else if !noticeMsg && !transientNotice && clipping}
							<p class="mt-2.5 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-left text-[12px] leading-snug font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
								<AlertTriangle size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
								<span>Túl hangos volt a felvétel - lépj kicsit távolabb a mikrofontól!</span>
							</p>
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

			<div class="pointer-events-none absolute inset-x-0 bottom-0">
				<div aria-hidden="true" class="h-10 bg-gradient-to-b from-transparent to-white dark:to-stone-900"></div>
				<div class="pointer-events-auto flex flex-col items-center bg-white pb-2 dark:bg-stone-900">
					{#if isAutoMode}
						{#if noisySuggestion && !scoring}
							<div class="mb-2 flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
								<span>Zajos a környezet?</span>
								<button
									type="button"
									onclick={() => switchRecordMode('manual')}
									class="font-extrabold underline underline-offset-2 hover:opacity-80"
								>
									Válts kézi módra
								</button>
							</div>
						{/if}

						{#if loading || initFailed}
							<!-- Betöltés vagy indítási hiba közben nincs alsó vezérlő. -->
						{:else if scoring}
							<div class="inline-flex h-11 items-center gap-2 rounded-full bg-stone-100 px-4 text-[13px] font-bold text-stone-600 dark:bg-white/10 dark:text-stone-200">
								<LoaderCircle size={16} class="animate-spin text-brand-500" aria-hidden="true" />
								<span>Kiejtés elemzése…</span>
							</div>
						{:else if needsMicGesture}
							<button
								type="button"
								onclick={() => void resumeHandsFreeByUser()}
								class="inline-flex h-11 items-center gap-2 rounded-full bg-brand-600 px-5 text-[13px] font-extrabold text-white shadow-md shadow-brand-600/25 transition hover:bg-brand-700 active:scale-95 dark:bg-brand-500 dark:hover:bg-brand-400"
							>
								<Mic size={16} aria-hidden="true" />
								<span>Mikrofon engedélyezése</span>
							</button>
						{:else if handsFreePausedByUser || (!startingMic && handsFreePhase === 'idle' && !ttsBusy && !playingMine)}
							<button
								type="button"
								onclick={() => void resumeHandsFreeByUser()}
								class="inline-flex h-11 items-center gap-2 rounded-full bg-brand-600 px-5 text-[13px] font-extrabold text-white shadow-md shadow-brand-600/25 transition hover:bg-brand-700 active:scale-95 dark:bg-brand-500 dark:hover:bg-brand-400"
							>
								<Mic size={16} aria-hidden="true" />
								<span>Figyelés folytatása</span>
							</button>
						{:else if ttsBusy || playingMine}
							<div class="inline-flex h-11 items-center gap-2 rounded-full bg-stone-100 px-4 text-[13px] font-bold text-stone-500 dark:bg-white/10 dark:text-stone-300">
								<Volume2 size={15} class="text-brand-500" aria-hidden="true" />
								<span>Lejátszás közben szünetel…</span>
							</div>
						{:else if startingMic}
							<div class="inline-flex h-11 items-center gap-2 rounded-full bg-stone-100 px-4 text-[13px] font-bold text-stone-500 dark:bg-white/10 dark:text-stone-300">
								<LoaderCircle size={15} class="animate-spin text-brand-500" aria-hidden="true" />
								<span>Mikrofon indítása…</span>
							</div>
						{:else}
							{#if isListeningOrSpeaking}
								<div class="mb-2 flex h-4 items-center gap-0.5" aria-hidden="true">
									{#each BAR_WEIGHTS as w, i (i)}
										{@const h = Math.max(
											22,
											Math.min(100, Math.round(micLevel * w * (handsFreePhase === 'speaking' ? 145 : 115)))
										)}
										<span
											class={[
												'w-1 rounded-full transition-[height,background-color] duration-75 motion-reduce:transition-none',
												handsFreePhase === 'speaking'
													? 'bg-red-500'
													: 'bg-emerald-500/80 dark:bg-emerald-400/80'
											]}
											style:height={`${h}%`}
										></span>
									{/each}
								</div>
							{/if}

							<div
								class={[
									'inline-flex h-11 items-center gap-2.5 rounded-full border px-4 text-[13px] font-bold transition-colors',
									handsFreePhase === 'speaking'
										? 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-300'
										: transientNotice
											? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
											: 'border-stone-200 bg-stone-50 text-ink-700 dark:border-white/10 dark:bg-white/5 dark:text-stone-200'
								]}
							>
								<span
									aria-hidden="true"
									class={[
										'size-2 rounded-full',
										handsFreePhase === 'speaking'
											? 'animate-pulse bg-red-500'
											: transientNotice
												? 'bg-amber-500'
												: handsFreePhase === 'listening'
													? 'animate-pulse bg-emerald-500'
													: 'bg-stone-400 dark:bg-stone-500'
									]}
								></span>
								<span>
									{#if handsFreePhase === 'speaking'}
										Beszéd észlelve…
									{:else if transientNotice}
										{transientNotice}
									{:else if handsFreePhase === 'listening'}
										Hallgatlak… Mondd ki!
									{:else}
										Újrafigyelés…
									{/if}
								</span>

								{#if handsFreePhase === 'speaking'}
									<button
										type="button"
										onclick={() => void mic?.forceFinishUtterance()}
										aria-label="Felvétel azonnali lezárása"
										class="ml-1 inline-flex h-7 items-center gap-1 rounded-full bg-red-600 px-2.5 text-[11px] font-extrabold text-white transition hover:bg-red-700 active:scale-95"
									>
										<Check size={12} strokeWidth={3} aria-hidden="true" /> Kész
									</button>
								{:else}
									<button
										type="button"
										onclick={() => void pauseHandsFreeByUser()}
										aria-label="Figyelés szüneteltetése"
										title="Figyelés szüneteltetése"
										class="ml-0.5 grid size-7 place-items-center rounded-full text-stone-400 transition hover:bg-stone-200/80 hover:text-ink-900 active:scale-95 dark:text-stone-400 dark:hover:bg-white/10 dark:hover:text-white"
									>
										<Pause size={13} aria-hidden="true" />
									</button>
								{/if}
							</div>
						{/if}
					{:else}
						{#if recording}
							<div class="mb-2.5 flex h-4 items-center gap-0.5" aria-hidden="true">
								{#each BAR_WEIGHTS as w, i (i)}
									{@const h = Math.max(20, Math.min(100, Math.round(micLevel * w * 130)))}
									<span
										class="w-1 rounded-full bg-red-500 transition-[height] duration-75 motion-reduce:transition-none"
										style:height={`${h}%`}
									></span>
								{/each}
							</div>
						{/if}

						<button
							type="button"
							disabled={loading || scoring || startingMic || initFailed || (!ready && !recording)}
							onclick={() => void toggleManualMic()}
							aria-label={recording ? 'Felvétel vége' : startingMic ? 'Mikrofon indítása' : 'Felvétel kezdése'}
							class={[
								'grid size-16 place-items-center rounded-full text-white shadow-lg transition active:scale-95 disabled:opacity-45 motion-reduce:transition-none',
								recording
									? 'bg-red-500 shadow-red-500/35 hover:bg-red-600'
									: 'bg-brand-600 shadow-brand-600/30 hover:bg-brand-700 dark:bg-brand-500 dark:hover:bg-brand-400'
							]}
						>
							{#if scoring || startingMic}
								<LoaderCircle size={26} class="animate-spin" aria-hidden="true" />
							{:else if recording}
								<Square size={22} fill="currentColor" aria-hidden="true" />
							{:else}
								<Mic size={26} aria-hidden="true" />
							{/if}
						</button>
					{/if}
				</div>
			</div>
		</div>
	</Drawer>
</div>
