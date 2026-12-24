<script lang="ts">
	import { untrack } from 'svelte';
	import { browser } from '$app/environment';
	import { Check, Lightbulb, LoaderCircle, Mic, RotateCcw, Undo2, Volume2, X } from '@lucide/svelte';
	import PronunciationModal from './pronunciation/PronunciationModal.svelte';
	import { speakWithPiper } from '$lib/pronunciation/piper-tts';
	import { phonemeLangForSpeechLang } from '$lib/pronunciation/piper-voices';
	import type { QuizQuestion } from '$lib/curriculum/curriculum';
	import type { SM2Mark } from '$lib/deck/sm2';
	import { buildDailyWordQueue, buildWordQueue, gradeSM2, todayDay } from '$lib/deck/sm2';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';

	/* Az esedékes és új szavak csomagonként követik egymást.
	   A hibás szó legfeljebb kétszer tér vissza, az eredményben egyszer számít.
	   Esedékes szavak nélkül a kevésbé biztos szavakból indul egy rövid kör. */

	interface Props {
		questions: QuizQuestion[];
		progress?: Record<string, Partial<SM2Mark> | undefined>;
		onMark?: (id: string, known: boolean) => void;
		onUndo?: (id: string, previous: Partial<SM2Mark> | undefined) => void;
		onDone?: (score: number, total: number) => void;
		swapped?: boolean;
		recentPackIds?: string[];
		cardToPack?: Record<string, string>;
		/** Csomagsorrend az összesített gyakorláshoz, a csomagok megjelenési sorrendjében. */
		packOrder?: string[];
		/** Oldalba ágyazva: nincs teljes magasság és alsó térköz, a lap görget. */
		embedded?: boolean;
		/** Egyedi csomagból indítva: azonnal az összes kártya jön, nem csak az esedékes. */
		includeAll?: boolean;
		/** TTS kiejtési nyelv (pl. en-GB, de-DE, it-IT, hu-HU). */
		speechLang?: string;
	}

	let {
		questions,
		progress = {},
		onMark,
		onUndo,
		onDone,
		swapped = false,
		recentPackIds = [],
		cardToPack = {},
		packOrder = [],
		embedded = false,
		includeAll = false,
		speechLang = ''
	}: Props = $props();

	const SWIPE_AT = 110;
	let today = $state(todayDay());
	/* Nem tudott szó visszapörgetése: ennyi kártyával később jön újra,
	   kártyánként legfeljebb ennyiszer egy meneten belül. */
	const REPEAT_GAP = 7;
	const REPEAT_MAX = 2;
	let reviewRound = $state(false);
	let repeats: Record<string, number> = {};
	let sessionProgress = $state<Record<string, Partial<SM2Mark> | undefined>>({});
	let outcomes = $state<Record<string, boolean>>({});
	let ready = $state(false);
	let questionIds = $derived(questions.map((q) => q.id).join('\n'));

	interface UndoEntry {
		idx: number;
		cardId: string;
		prevOutcome: boolean | undefined;
		hadOutcome: boolean;
		prevProgress: Partial<SM2Mark> | undefined;
		requeued: boolean;
		prevRepeat: number;
		queueLenBefore: number;
	}
	let undoStack = $state<UndoEntry[]>([]);
	let canSpeak = $derived(browser && !!speechLang);
	let phonemeLang = $derived(phonemeLangForSpeechLang(speechLang));
	let ttsBusy = $state(false);
	let pronOpen = $state(false);
	let pronWord = $state('');
	let queue = $state<{ q: QuizQuestion; isNew?: boolean }[]>([]);
	let idx = $state(0);
	let revealed = $state(false);
	let known = $derived(Object.values(outcomes).filter(Boolean).length);
	let reviewed = $derived(Object.keys(outcomes).length);
	let missed = $derived(reviewed - known);
	let notified = $state(false);
	let dragging = $state(false);
	let dragX = $state(0);
	let exitDir = $state<0 | 1 | -1>(0);
	let startX = 0;
	let startY = 0;
	let vertical = false;
	let moved = false;
	let exitTimer: ReturnType<typeof setTimeout> | undefined;
	let suppressAnim = $state(false);

	let finished = $derived(queue.length > 0 && idx >= queue.length);
	let current = $derived(queue[Math.min(idx, queue.length - 1)] ?? null);
	let done = $derived(Math.min(idx, queue.length));
	let pct = $derived(queue.length > 0 ? Math.round((done / queue.length) * 100) : 0);

	function deal(mode: 'daily' | 'extra' | 'missed' = 'daily') {
		clearTimeout(exitTimer);
		today = todayDay();
		const remaining = questions.filter((q) => !(q.id in outcomes));
		const pool = mode === 'missed'
			? questions.filter((q) => outcomes[q.id] === false)
			: mode === 'extra' && remaining.length > 0 ? remaining : questions;
		sessionProgress = { ...progress, ...sessionProgress };
		const options = { today, recentPackIds, cardToPack, packOrder };
		const q = mode === 'missed' || includeAll
			? buildWordQueue(pool, sessionProgress, { ...options, includeFuture: true })
			: buildDailyWordQueue(pool, sessionProgress, options);
		reviewRound = q.length > 0 && q.every((e) => e.meta.isFuture);
		queue = q.map((e) => ({ q: e.item, isNew: e.meta.isNew }));
		idx = 0;
		revealed = false;
		outcomes = {};
		undoStack = [];
		notified = false;
		repeats = {};
		ready = true;
		showInstant();
	}

	/** Csak a kör végén még hibás szavakat vesszük elő újra. */
	function repeatMissed() {
		deal('missed');
	}

	function requeue(card: { q: QuizQuestion }) {
		const n = repeats[card.q.id] ?? 0;
		if (n >= REPEAT_MAX) return;
		repeats[card.q.id] = n + 1;
		queue.splice(Math.min(idx + REPEAT_GAP, queue.length), 0, card);
	}

	function showInstant() {
		suppressAnim = true;
		dragX = 0;
		exitDir = 0;
		dragging = false;
		if (browser) {
			requestAnimationFrame(() => {
				requestAnimationFrame(() => {
					suppressAnim = false;
				});
			});
		} else {
			suppressAnim = false;
		}
	}

	$effect(() => {
		void questionIds;
		untrack(() => {
			sessionProgress = { ...progress };
			outcomes = {};
			deal();
		});
	});

	$effect(() => {
		void swapped;
		untrack(() => {
			revealed = false;
		});
	});

	$effect(() => {
		return () => clearTimeout(exitTimer);
	});

	$effect(() => {
		if (finished && !notified && queue.length > 0) {
			notified = true;
			onDone?.(known, reviewed);
		}
	});

	function grade(knew: boolean, dir: 1 | -1) {
		if (finished || exitDir !== 0 || !current) return;
		const card = current;
		clearTimeout(exitTimer);
		dragging = false;
		today = todayDay();
		const prevProgress = sessionProgress[card.q.id];
		const hadOutcome = card.q.id in outcomes;
		const prevOutcome = outcomes[card.q.id];
		const prevRepeat = repeats[card.q.id] ?? 0;
		const queueLenBefore = queue.length;
		const next = gradeSM2(prevProgress, knew, today);
		sessionProgress = { ...sessionProgress, [card.q.id]: next };
		outcomes = { ...outcomes, [card.q.id]: knew };
		const willRequeue = !knew && prevRepeat < REPEAT_MAX;
		undoStack = [
			...undoStack.slice(-14),
			{
				idx,
				cardId: card.q.id,
				prevOutcome,
				hadOutcome,
				prevProgress,
				requeued: willRequeue,
				prevRepeat,
				queueLenBefore
			}
		];
		onMark?.(card.q.id, knew);
		exitDir = dir;
		dragX = dir * 700;
		exitTimer = setTimeout(() => {
			idx += 1;
			// Nem tudott szó pár kártyával később újra jön, okos ismétlés.
			if (!knew) requeue(card);
			revealed = false;
			showInstant();
		}, 260);
	}

	function undoLast() {
		if (exitDir !== 0 || undoStack.length === 0) return;
		clearTimeout(exitTimer);
		const last = undoStack[undoStack.length - 1];
		undoStack = undoStack.slice(0, -1);
		if (last.requeued && queue.length > last.queueLenBefore) {
			const targetPos = Math.min(last.idx + REPEAT_GAP, last.queueLenBefore);
			if (queue[targetPos]?.q.id === last.cardId) {
				queue = [...queue.slice(0, targetPos), ...queue.slice(targetPos + 1)];
			}
		}
		repeats[last.cardId] = last.prevRepeat;
		if (last.hadOutcome) {
			outcomes = { ...outcomes, [last.cardId]: last.prevOutcome ?? false };
		} else {
			const nextOutcomes = { ...outcomes };
			delete nextOutcomes[last.cardId];
			outcomes = nextOutcomes;
		}
		sessionProgress = { ...sessionProgress, [last.cardId]: last.prevProgress };
		onUndo?.(last.cardId, last.prevProgress);
		idx = last.idx;
		revealed = true;
		showInstant();
	}

	async function speakText(text: string, e: Event) {
		e.stopPropagation();
		if (!canSpeak || !text.trim() || ttsBusy) return;
		ttsBusy = true;
		try {
			await speakWithPiper(text.trim(), speechLang);
		} finally {
			ttsBusy = false;
		}
	}

	function openPronunciation(wordText: string, e: Event) {
		e.stopPropagation();
		const clean = wordText.trim();
		if (!clean) return;
		pronWord = clean;
		pronOpen = true;
	}

	function onDown(e: PointerEvent) {
		if (finished || exitDir !== 0 || !e.isPrimary || e.button !== 0) return;
		dragging = true;
		moved = false;
		vertical = false;
		startX = e.clientX;
		startY = e.clientY;
		try {
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		} catch {
			// capture nélkül is működik
		}
	}

	function onMove(e: PointerEvent) {
		if (!dragging || exitDir !== 0) return;
		const dx = e.clientX - startX;
		const dy = e.clientY - startY;
		if (!moved && Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
		moved = true;
		if (!vertical && Math.abs(dy) > Math.abs(dx) * 1.4) {
			vertical = true;
			dragging = false;
			dragX = 0;
			return;
		}
		if (!vertical) dragX = dx;
	}

	function onUp() {
		if (!dragging) return;
		dragging = false;
		if (!moved) {
			if (exitDir !== 0) return;
			revealed = !revealed;
			return;
		}
		if (vertical) {
			dragX = 0;
			return;
		}
		if (dragX > SWIPE_AT) grade(true, 1);
		else if (dragX < -SWIPE_AT) grade(false, -1);
		else dragX = 0;
	}

	function cancelDrag() {
		dragging = false;
		dragX = 0;
	}

	$effect(() => {
		if (!browser) return;
		const onKey = (e: KeyboardEvent) => {
			if (pronOpen || finished || exitDir !== 0 || e.repeat) return;
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
			if (e.key === 'ArrowRight') {
				e.preventDefault();
				grade(true, 1);
			} else if (e.key === 'ArrowLeft') {
				e.preventDefault();
				grade(false, -1);
			} else if (e.key === ' ' || e.key === 'Enter') {
				if (t && (t.tagName === 'BUTTON' || t.tagName === 'A')) return;
				e.preventDefault();
				revealed = !revealed;
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	let dragStyle = $derived(
		suppressAnim
			? `transform: none; opacity: 1; transition: none;`
			: exitDir !== 0
				? `transform: translateX(${dragX}px) rotate(${dragX / 18}deg); opacity: 0; transition: transform 0.26s ease-in, opacity 0.26s;`
				: dragging
					? `transform: translateX(${dragX}px) rotate(${dragX / 22}deg); transition: none;`
					: `transform: translateX(0px) rotate(0deg); transition: transform 0.25s cubic-bezier(0.32,0.72,0,1);`
	);

	let hintOpacity = $derived(Math.min(Math.abs(dragX) / 80, 1));
	let swipeDir = $derived(dragging && Math.abs(dragX) > 20 ? (dragX > 0 ? 'right' : 'left') : null);

	function fitSize(text: string | undefined, base: number): number {
		const len = (text ?? '').trim().length;
		if (len <= 8) return base + 14;
		if (len <= 20) return base + 10;
		if (len <= 40) return base + 6;
		if (len <= 80) return base + 2;
		if (len <= 160) return base;
		if (len <= 300) return base - 2;
		return base - 4;
	}

	let qSize = $derived(current ? fitSize(current.q.question_text, 20) : 20);
	let aSize = $derived(current ? fitSize(current.q.correct_answer, 21) : 21);
	let frontLabel = $derived(swapped ? 'Definíció' : 'Kifejezés');
	let backLabel = $derived(swapped ? 'Kifejezés' : 'Definíció');
	let frontText = $derived(current ? (swapped ? current.q.correct_answer : current.q.question_text) : '');
	let backText = $derived(current ? (swapped ? current.q.question_text : current.q.correct_answer) : '');
	let frontSize = $derived(swapped ? aSize : qSize);
	let backSize = $derived(swapped ? qSize : aSize);
	let nextKnownDays = $derived.by(() => {
		if (!current) return 1;
		return gradeSM2(sessionProgress[current.q.id], true, today).intervalDays;
	});
	let nextKnownLabel = $derived(nextKnownDays <= 1 ? '1 nap' : `${nextKnownDays} nap`);
	let flipCls = $derived(
		suppressAnim
			? 'relative h-full transition-none [transform-style:preserve-3d]'
			: 'relative h-full transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none [transform-style:preserve-3d]'
	);
</script>

{#if ready && queue.length === 0}
	<EmptyState title="Nincs gyakorolható szó" description="Ebben a csomagban még nincsenek szavak." />
{:else if finished}
	<div class="mx-auto w-full max-w-[550px] py-6">
		<div class="rounded-[20px] bg-stone-100 p-6 text-center sm:p-8 dark:bg-white/5">
			<div class="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
				<Check size={26} aria-hidden="true" />
			</div>
			<h2 class="font-display text-[24px] font-extrabold text-ink-900 dark:text-white">
				Kör teljesítve
			</h2>
			<p class="mt-2 text-sm font-medium text-stone-500 dark:text-stone-400">
				{reviewed} szót gyakoroltál, {known} helyes.{#if missed > 0} {missed} szó még gyakorlást igényel.{/if}
			</p>
			<p class="mt-1 text-sm text-stone-500 dark:text-stone-400">
				Bármikor indíthatsz új gyakorlókört.
			</p>
			<div class="mt-4 flex flex-wrap justify-center gap-2">
				{#if missed > 0}
					<Button variant="outline" onclick={repeatMissed}>
						<RotateCcw size={16} /> A nehezebb szavak újra ({missed})
					</Button>
				{/if}
				<Button onclick={() => deal('extra')}>
					Új gyakorlókör
				</Button>
			</div>
		</div>
	</div>
{:else if current}
	<div class={['mx-auto flex w-full max-w-[550px] flex-col', embedded ? 'min-h-[calc(100dvh-260px)]' : 'min-h-[calc(100dvh-140px)]']}>
		<div class="flex items-center gap-2">
			<div
				class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10"
				role="progressbar"
				aria-valuenow={done}
				aria-valuemin={0}
				aria-valuemax={queue.length}
				aria-label="Haladás"
			>
				<div
					class="h-full rounded-full bg-brand-500 transition-all duration-300 motion-reduce:transition-none"
					style="width: {pct}%"
				></div>
			</div>
			<p class="shrink-0 text-[13px] font-bold text-stone-500 tabular-nums dark:text-stone-400">
				{done + 1}/{queue.length}
			</p>
		</div>

		<div class="grid flex-1 place-items-center pt-3">
			<div class="w-full">
				<div class="anim-pop relative h-72 sm:h-80 [perspective:1400px]">
					<div
						role="button"
						tabindex="0"
						aria-label="Kártya: {revealed ? backText : frontText}. Koppintás a fordításhoz, húzás jobbra, ha tudod, balra, ha nem tudod."
						onpointerdown={onDown}
						onpointermove={onMove}
						onpointerup={onUp}
						onpointercancel={cancelDrag}
						style={dragStyle}
						class="absolute inset-0 cursor-grab touch-pan-y rounded-[24px] outline-none select-none focus-visible:ring-4 focus-visible:ring-brand-400 active:cursor-grabbing"
					>
						<div class={[flipCls, revealed ? '[transform:rotateY(180deg)]' : '']}>
							<div
								aria-hidden={revealed}
								class={[
									'absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-hidden rounded-[24px] border bg-white p-6 text-center shadow-lg shadow-stone-900/5 [backface-visibility:hidden] dark:bg-stone-900 dark:shadow-black/30',
									swipeDir === 'right'
										? 'border-emerald-500 ring-4 ring-emerald-500/40 dark:border-emerald-400'
										: swipeDir === 'left'
											? 'border-red-500 ring-4 ring-red-500/40 dark:border-red-400'
											: 'border-stone-200 dark:border-white/10'
								]}
							>
								<div class="pointer-events-none absolute inset-x-4 top-3.5 flex items-center justify-between gap-2">
									<span class="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-bold text-stone-500 dark:bg-white/10 dark:text-stone-400">
										{current.isNew ? 'Új' : reviewRound ? 'Átismétlés' : 'Ismétlés'}
									</span>
									{#if canSpeak && !swapped}
										<button
											type="button"
											onclick={(e) => speakText(frontText, e)}
											onpointerdown={(e) => e.stopPropagation()}
											onpointerup={(e) => e.stopPropagation()}
											aria-label="Kiejtés meghallgatása"
											disabled={ttsBusy}
											class="pointer-events-auto grid size-8 place-items-center rounded-full bg-stone-100 text-stone-500 transition hover:bg-stone-200 hover:text-ink-900 active:scale-95 disabled:opacity-60 dark:bg-white/10 dark:text-stone-300 dark:hover:bg-white/15 dark:hover:text-white"
										>
											{#if ttsBusy}<LoaderCircle size={15} class="animate-spin" aria-hidden="true" />{:else}<Volume2 size={16} aria-hidden="true" />{/if}
										</button>
									{/if}
								</div>
								<p class="text-[11px] font-bold tracking-widest text-stone-400 uppercase dark:text-stone-500">
									{frontLabel}
								</p>
								<p
									class="max-h-full overflow-y-auto leading-snug font-extrabold text-balance text-ink-900 dark:text-white"
									style="font-size: {frontSize}px"
								>
									{frontText}
								</p>
								{#if phonemeLang && !swapped}
									<button
										type="button"
										onclick={(e) => openPronunciation(frontText, e)}
										onpointerdown={(e) => e.stopPropagation()}
										onpointerup={(e) => e.stopPropagation()}
										class="mt-1 inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-3.5 text-[13px] font-bold text-ink-900 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 active:scale-95 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:border-brand-400/60 dark:hover:bg-brand-500/20 dark:hover:text-white"
									>
										<Mic size={15} aria-hidden="true" /> Kiejtés gyakorlás
									</button>
								{/if}
								<p class="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-stone-400 dark:text-stone-500">
									<Lightbulb size={15} aria-hidden="true" /> Koppints a felfedéshez
								</p>
								{#if swipeDir}
									<div
										aria-hidden="true"
										class={[
											'pointer-events-none absolute inset-0 flex items-center justify-center',
											swipeDir === 'right' ? 'bg-emerald-500' : 'bg-red-500'
										]}
										style="opacity: {hintOpacity}"
									>
										<span
											class="inline-flex items-center gap-2 rounded-2xl bg-white/20 px-5 py-2.5 text-[26px] font-extrabold tracking-tight text-white"
										>
											{#if swipeDir === 'right'}
												<Check size={26} strokeWidth={3.5} aria-hidden="true" /> Tudom
											{:else}
												<X size={26} strokeWidth={3.5} aria-hidden="true" /> Nem tudom
											{/if}
										</span>
									</div>
								{/if}
							</div>
							<div
								aria-hidden={!revealed}
								class={[
									'absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-hidden rounded-[24px] bg-brand-600 p-6 text-center shadow-lg shadow-brand-600/25 [backface-visibility:hidden] [transform:rotateY(180deg)] dark:bg-brand-500',
									swipeDir === 'right'
										? 'ring-4 ring-emerald-300'
										: swipeDir === 'left'
											? 'ring-4 ring-red-300'
											: ''
								]}
							>
								{#if canSpeak && swapped}
									<button
										type="button"
										onclick={(e) => speakText(backText, e)}
										onpointerdown={(e) => e.stopPropagation()}
										onpointerup={(e) => e.stopPropagation()}
										aria-label="Kiejtés meghallgatása"
										disabled={ttsBusy}
										class="absolute top-3.5 right-4 grid size-8 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95 disabled:opacity-60"
									>
										{#if ttsBusy}<LoaderCircle size={15} class="animate-spin" aria-hidden="true" />{:else}<Volume2 size={16} aria-hidden="true" />{/if}
									</button>
								{/if}
								<p class="text-[11px] font-bold tracking-widest text-white/60 uppercase">{backLabel}</p>
								<p
									class="max-h-full overflow-y-auto leading-snug font-extrabold text-balance text-white"
									style="font-size: {backSize}px"
								>
									{backText}
								</p>
								{#if phonemeLang && swapped}
									<button
										type="button"
										onclick={(e) => openPronunciation(backText, e)}
										onpointerdown={(e) => e.stopPropagation()}
										onpointerup={(e) => e.stopPropagation()}
										class="mt-2 inline-flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-[13px] font-bold text-white transition hover:bg-white/25 active:scale-95"
									>
										<Mic size={15} aria-hidden="true" /> Kiejtés gyakorlás
									</button>
								{/if}
								{#if swipeDir}
									<div
										aria-hidden="true"
										class={[
											'pointer-events-none absolute inset-0 flex items-center justify-center',
											swipeDir === 'right' ? 'bg-emerald-500' : 'bg-red-500'
										]}
										style="opacity: {hintOpacity}"
									>
										<span
											class="inline-flex items-center gap-2 rounded-2xl bg-white/20 px-5 py-2.5 text-[26px] font-extrabold tracking-tight text-white"
										>
											{#if swipeDir === 'right'}
												<Check size={26} strokeWidth={3.5} aria-hidden="true" /> Tudom
											{:else}
												<X size={26} strokeWidth={3.5} aria-hidden="true" /> Nem tudom
											{/if}
										</span>
									</div>
								{/if}
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>

		<div class={['pt-3', embedded ? '' : 'pb-24']}>
			{#if !revealed}
				<div class="flex items-center gap-2">
					{#if undoStack.length > 0}
						<button
							type="button"
							onclick={undoLast}
							aria-label="Előző kártya visszavonása"
							title="Visszavonás"
							class="grid min-h-[52px] w-[52px] shrink-0 place-items-center rounded-2xl border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-50 hover:text-ink-900 active:scale-[0.97] dark:border-white/10 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-white/5 dark:hover:text-white"
						>
							<Undo2 size={20} aria-hidden="true" />
						</button>
					{/if}
					<button
						type="button"
						disabled={exitDir !== 0}
						onclick={() => (revealed = true)}
						class="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl bg-brand-600 px-4 py-3 text-[16px] font-extrabold text-white transition hover:bg-brand-700 active:scale-[0.98] dark:bg-brand-500 dark:hover:bg-brand-400"
					>
						Válasz mutatása
					</button>
				</div>
			{:else}
				<div class="flex items-center gap-2">
					{#if undoStack.length > 0}
						<button
							type="button"
							onclick={undoLast}
							aria-label="Előző kártya visszavonása"
							title="Visszavonás"
							class="grid min-h-[52px] w-[52px] shrink-0 place-items-center rounded-2xl border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-50 hover:text-ink-900 active:scale-[0.97] dark:border-white/10 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-white/5 dark:hover:text-white"
						>
							<Undo2 size={20} aria-hidden="true" />
						</button>
					{/if}
					<button
						type="button"
						disabled={exitDir !== 0}
						onclick={() => grade(false, -1)}
						class="inline-flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-red-500 px-3 py-2.5 text-[15px] font-extrabold text-white transition hover:bg-red-600 active:scale-[0.98]"
						aria-label="Nem tudom"
					>
						<X size={19} strokeWidth={3} aria-hidden="true" />
						<span>Nem tudtam</span>
					</button>
					<button
						type="button"
						disabled={exitDir !== 0}
						onclick={() => grade(true, 1)}
						class="inline-flex min-h-[52px] flex-1 flex-col items-center justify-center rounded-2xl bg-emerald-500 px-3 py-1.5 leading-tight text-white transition hover:bg-emerald-600 active:scale-[0.98]"
						aria-label="Tudtam"
					>
						<span class="inline-flex items-center gap-1.5 text-[15px] font-extrabold">
							<Check size={19} strokeWidth={3} aria-hidden="true" /> Tudtam
						</span>
						<span class="text-[11px] font-semibold text-white/80">{nextKnownLabel} múlva</span>
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#if phonemeLang}
	<PronunciationModal
		open={pronOpen}
		word={pronWord}
		lang={phonemeLang}
		onClose={() => (pronOpen = false)}
	/>
{/if}
