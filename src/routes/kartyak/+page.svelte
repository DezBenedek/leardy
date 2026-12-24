<script lang="ts">
	import { getTutorial } from '$lib/tutorial/controller.svelte';
	import { mutationFetch } from '$lib/platform/mutation-fetch';
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import {
		ChevronDown,
		Folder,
		FolderOpen,
		Plus,
		SlidersHorizontal
	} from '@lucide/svelte';
	import type { LevelNode, Package, Subject } from '$lib/curriculum/curriculum';
	import { loadDeckOpened, normHu } from '$lib/deck/deck-history';
	import { Query } from '$lib/state/query.svelte';
	import { loadScope, saveScope } from '$lib/platform/scope';
	import { toast } from '$lib/state/toast.svelte';
	import IconButton from '$lib/ui/IconButton.svelte';
	import SearchInput from '$lib/ui/SearchInput.svelte';
	import AddSheet from './AddSheet.svelte';
	import CollectionsSheet from './CollectionsSheet.svelte';
	import DeckPickerSheets from './DeckPickerSheets.svelte';
	import DeckSheet from './DeckSheet.svelte';
	import FilterPickerSheets from './FilterPickerSheets.svelte';
	import FilterSheet from './FilterSheet.svelte';
	import ItemCollectionsSheet from './ItemCollectionsSheet.svelte';
	import LibraryList from './LibraryList.svelte';
	import {
		type Collection,
		createCollectionApi,
		deleteCollectionApi,
		fetchCollectionsRaw,
		loadSavedCollection,
		renameCollectionApi,
		saveCollectionScope,
		setItemCollectionsApi
	} from './collections-api';
	import { fetchLevelsRaw, fetchLibraryRaw, fetchSubjectsRaw } from './library-api';
	import { describe, LIB_SORT_KEY, loadLibSort, markFromLibrary, pkgHaystack } from './library-format';
	import { filterLevelLabel, libSortOptions } from './library-ui';

	const tutorial = getTutorial();
	/* Feladataim: saját és mentett tanulási anyagok + gyűjteményekbe rendezés. */

	/* A memóriában őrzött adat azonnal látszik, megnyitáskor újraellenőrizzük. */
	const SUBJECTS_TTL = 30 * 60_000;
	const SUBJECTS_STALE = 2 * 3_600_000;
	const LEVELS_TTL = 15 * 60_000;
	const LEVELS_STALE = 3_600_000;
	const LIB_TTL = 10 * 60_000;
	const LIB_STALE = 30 * 60_000;
	const COL_TTL = 10 * 60_000;
	const COL_STALE = 30 * 60_000;

	const savedScope = loadScope('kartyak');
	let subjectId = $state(savedScope.subject);
	let levelId = $state(savedScope.level);
	let collectionId = $state(loadSavedCollection());

	const subjectsQ = new Query<Subject[]>();
	const levelsQ = new Query<LevelNode[]>();
	const libraryQ = new Query<Package[]>();
	const collectionsQ = new Query<Collection[]>();

	// Első paint előtti előtöltés: visszalépéskor rögtön adat, skeleton nélkül.
	untrack(() => {
		subjectsQ.prime('subjects', SUBJECTS_STALE);
		levelsQ.prime(subjectId ? `levels:${subjectId}` : null, LEVELS_STALE);
		libraryQ.prime('library', LIB_STALE);
		collectionsQ.prime('collections', COL_STALE);
	});

	let subjects = $derived(subjectsQ.data ?? []);
	let levels = $derived(levelsQ.data ?? []);
	let library = $derived(libraryQ.data ?? []);
	let collections = $state<Collection[]>([]);
	$effect(() => {
		if (collectionsQ.data) collections = collectionsQ.data;
	});
	let loading = $derived(libraryQ.loading);

	let libraryKeys = $derived(new Set(library.map((p) => p.quizId)));
	let collectionMemberships = $derived.by(() => {
		const map = new Map<string, string[]>();
		for (const c of collections) {
			for (const key of c.itemKeys) {
				const list = map.get(key) ?? [];
				list.push(c.id);
				map.set(key, list);
			}
		}
		return map;
	});
	let unassignedCount = $derived(
		library.filter((p) => (collectionMemberships.get(p.quizId)?.length ?? 0) === 0).length
	);
	let activeCollection = $derived(collections.find((c) => c.id === collectionId) ?? null);
	let activeCollectionLabel = $derived(
		collectionId === '__none__'
			? 'Besorolatlan'
			: activeCollection?.title ?? 'Összes'
	);
	let activeCollectionCount = $derived(
		collectionId === '__none__'
			? unassignedCount
			: activeCollection
				? activeCollection.itemKeys.filter((k) => libraryKeys.has(k)).length
				: library.length
	);
	function countForCollection(id: string): number {
		const col = collections.find((c) => c.id === id);
		if (!col) return 0;
		return col.itemKeys.filter((k) => libraryKeys.has(k)).length;
	}
	function collectionCountForItem(itemKey: string): number {
		return collectionMemberships.get(itemKey)?.length ?? 0;
	}

	let collectionsOpen = $state(false);
	let organizingPkg = $state<Package | null>(null);
	let organizeBusy = $state(false);

	/** A lenyílókban csak olyan tantárgy/tananyag szerepel, amihez van könyvtári csomag. */
	let libSubjects = $derived(subjects.filter((s) => library.some((p) => p.subjectId === s.id)));
	let libLevels = $derived(
		levels.filter((l) =>
			library.some((p) => p.levelId === l.id && (!p.subjectId || p.subjectId === subjectId))
		)
	);

	/* Keresés + eredet-szűrő + rendezés. A rendezést megjegyezzük. */

	let query = $state('');
	let origin: 'all' | 'mine' | 'saved' = $state('all');
	let sortId = $state(loadLibSort());
	let filterOpen = $state(false);
	let addOpen = $state(false);
	$effect(() => tutorial?.register('cards', {
		prepare(step) { addOpen = step.id === 'cards-discover'; searchFocus = false; },
		close() { addOpen = false; }
	}));
	/** Fókuszban a kereső: a sor gombjai összehúzódnak, a mező szélesre nyílik. */
	let searchFocus = $state(false);
	let fPicker = $state<'subject' | 'level' | 'sort' | null>(null);

	let filterSubjectTitle = $derived(
		subjectId ? (libSubjects.find((s) => s.id === subjectId)?.title ?? 'Összes') : 'Összes'
	);
	let filterLevelTitle = $derived(
		levelId ? (libLevels.find((l) => l.id === levelId)?.title ?? 'Mindegyik') : 'Mindegyik'
	);
	let filterSortTitle = $derived(libSortOptions.find((o) => o.id === sortId)?.title ?? 'Rendezés');

	/** Aktív szűrők száma a szűrőgomb jelvényéhez. */
	let activeFilterCount = $derived(
		(subjectId ? 1 : 0) + (levelId ? 1 : 0) + (origin !== 'all' ? 1 : 0) + (sortId !== 'recent' ? 1 : 0)
	);

	/** Csomagszám tantárgyanként és tananyagonként a szűrő-drawer felirataihoz. */
	let libCountBySubject = $derived.by(() => {
		const m = new Map<string, number>();
		for (const p of library) {
			if (!p.subjectId) continue;
			m.set(p.subjectId, (m.get(p.subjectId) ?? 0) + 1);
		}
		return m;
	});
	let libCountByLevel = $derived.by(() => {
		const m = new Map<string, number>();
		for (const p of library) {
			if (!p.levelId) continue;
			m.set(p.levelId, (m.get(p.levelId) ?? 0) + 1);
		}
		return m;
	});

	function resetFilters() {
		subjectId = '';
		levelId = '';
		origin = 'all';
		sortId = 'recent';
	}

	/** Szűrés a könyvtárra (gyűjtemény + eredet + kereső + tantárgy/szint). */
	let filtered = $derived(
		library.filter((p) => {
			if (collectionId === '__none__') {
				if ((collectionMemberships.get(p.quizId)?.length ?? 0) > 0) return false;
			} else if (collectionId) {
				if (!activeCollection?.itemKeys.includes(p.quizId)) return false;
			}
			if (origin === 'mine' && !p.mine) return false;
			if (origin === 'saved' && p.mine) return false;
			const q = normHu(query.trim());
			if (q && !pkgHaystack(p).includes(q)) return false;
			if (p.mine && !p.subjectId) return true;
			if (subjectId && p.subjectId !== subjectId) return false;
			if (levelId && p.levelId !== levelId) return false;
			return true;
		})
	);

	let visible = $derived.by(() => {
		const list = [...filtered];
		if (sortId === 'name') {
			list.sort((a, b) => a.title.localeCompare(b.title, 'hu'));
		} else if (sortId === 'cards') {
			list.sort((a, b) => b.questionCount - a.questionCount || a.title.localeCompare(b.title, 'hu'));
		} else {
			const opened = loadDeckOpened();
			list.sort((a, b) => {
				const ta = opened[a.quizId] ?? 0;
				const tb = opened[b.quizId] ?? 0;
				if (ta !== tb) return tb - ta;
				return a.title.localeCompare(b.title, 'hu');
			});
		}
		return list;
	});

	// Nézet + új csomag
	let deckOpen = $state(false);
	let picker = $state<'subject' | null>(null);
	let dTitle = $state('');
	let dDescription = $state('');
	let dSubject = $state('');
	let dBusy = $state(false);
	/** Automatikus típus a választott tantárgy alapján: nyelvnél Szókártya, máshol Tanulókártya. */

	let dSubjectTitle = $derived(subjects.find((s) => s.id === dSubject)?.title ?? '');

	function openDeckSheet() {
		dTitle = '';
		dDescription = '';
		dSubject = subjectId;
		dBusy = false;
		picker = null;
		deckOpen = true;
	}

	function onDSubject(v: string) {
		dSubject = v;
		picker = null;
	}

	async function saveDeck() {
		if (!dTitle.trim()) {
			toast.warning('Hiányzik a cím', 'Add meg a csomag címét!');
			return;
		}
		if (dBusy) return;
		dBusy = true;
		try {
			const res = await mutationFetch('/api/decks', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title: dTitle.trim(),
					description: dDescription.trim(),
					kind: 'cards',
					subjectId: dSubject || undefined
				})
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Hiba történt.');
			if (collectionId && collectionId !== '__none__' && activeCollection && j.id) {
				const newKey = `deck:${j.id}`;
				try {
					await setItemCollectionsApi(newKey, [collectionId]);
					collections = collections.map((c) =>
						c.id === collectionId && !c.itemKeys.includes(newKey)
							? { ...c, itemKeys: [...c.itemKeys, newKey] }
							: c
					);
					collectionsQ.touch();
				} catch {
					// a csomag létrejött, a besorolás később módosítható
				}
			}
			toast.success('Csomag létrehozva!', 'Vedd fel a kártyákat a szerkesztőben.');
			deckOpen = false;
			libraryQ.touch();
			markFromLibrary();
			void goto(`/kartyak/${encodeURIComponent(`deck:${j.id}`)}`);
		} catch (e) {
			toast.error('Nem sikerült létrehozni', e instanceof Error ? e.message : 'Hiba történt.');
		} finally {
			dBusy = false;
		}
	}

	$effect(() => {
		subjectsQ.load('subjects', fetchSubjectsRaw, SUBJECTS_TTL, SUBJECTS_STALE);
	});

	// Mentett tantárgy érvényesítése: üres = Összes, érvénytelen visszaáll Összesre.
	$effect(() => {
		if (!subjectsQ.data || !libraryQ.data) return;
		if (subjectId && !libSubjects.some((s) => s.id === subjectId)) {
			subjectId = '';
		}
	});

	// Visszatöltött tananyagot az első betöltés nem nullázza, váltáskor igen.
	let prevSubject = $state<string | null>(null);

	$effect(() => {
		const id = subjectId;
		if (prevSubject !== null && prevSubject !== id) levelId = '';
		prevSubject = id;
		levelsQ.load(id ? `levels:${id}` : null, (cached) => fetchLevelsRaw(id, cached), LEVELS_TTL, LEVELS_STALE);
	});

	// Mentett tananyag érvényesítése (csak kártyás tananyag maradhat).
	$effect(() => {
		if (!libraryQ.data) return;
		if (levelId && !libLevels.some((l) => l.id === levelId)) levelId = '';
	});

	$effect(() => {
		libraryQ.load('library', fetchLibraryRaw, LIB_TTL, LIB_STALE);
	});

	$effect(() => {
		collectionsQ.load('collections', fetchCollectionsRaw, COL_TTL, COL_STALE);
	});

	// Mentett gyűjtemény érvényesítése a betöltött lista alapján.
	$effect(() => {
		if (!collectionsQ.data) return;
		if (collectionId && collectionId !== '__none__' && !collections.some((c) => c.id === collectionId)) {
			collectionId = '';
		}
		if (collectionId === '__none__' && collections.length === 0) {
			collectionId = '';
		}
	});

	// Utolsó választás mentése.
	$effect(() => {
		saveScope('kartyak', { subject: subjectId, level: levelId });
	});
	$effect(() => {
		saveCollectionScope(collectionId);
	});
	$effect(() => {
		try {
			localStorage.setItem(LIB_SORT_KEY, sortId);
		} catch {
			// tiltott storage
		}
	});

	async function handleCreateCollection(title: string): Promise<boolean> {
		try {
			const created = await createCollectionApi(title);
			collections = [...collections, created];
			collectionsQ.touch();
			toast.success('Gyűjtemény létrehozva!', created.title);
			return true;
		} catch (e) {
			toast.error('Nem sikerült létrehozni', e instanceof Error ? e.message : 'Hiba történt.');
			return false;
		}
	}

	async function handleRenameCollection(id: string, title: string): Promise<boolean> {
		try {
			await renameCollectionApi(id, title);
			collections = collections.map((c) => (c.id === id ? { ...c, title } : c));
			collectionsQ.touch();
			return true;
		} catch (e) {
			toast.error('Nem sikerült átnevezni', e instanceof Error ? e.message : 'Hiba történt.');
			return false;
		}
	}

	async function handleDeleteCollection(id: string): Promise<void> {
		try {
			await deleteCollectionApi(id);
			collections = collections.filter((c) => c.id !== id);
			if (collectionId === id) collectionId = '';
			collectionsQ.touch();
			toast.success('Gyűjtemény törölve.');
		} catch (e) {
			toast.error('Nem sikerült törölni', e instanceof Error ? e.message : 'Hiba történt.');
		}
	}

	async function handleToggleItemCollection(colId: string): Promise<void> {
		const pkg = organizingPkg;
		if (!pkg || organizeBusy) return;
		const itemKey = pkg.quizId;
		const current = collectionMemberships.get(itemKey) ?? [];
		const next = current.includes(colId) ? current.filter((x) => x !== colId) : [...current, colId];
		organizeBusy = true;
		try {
			const saved = await setItemCollectionsApi(itemKey, next);
			const savedSet = new Set(saved);
			collections = collections.map((c) => {
				const has = c.itemKeys.includes(itemKey);
				const want = savedSet.has(c.id);
				if (has === want) return c;
				return {
					...c,
					itemKeys: want ? [...c.itemKeys, itemKey] : c.itemKeys.filter((k) => k !== itemKey)
				};
			});
			collectionsQ.touch();
		} catch (e) {
			toast.error('Nem sikerült menteni', e instanceof Error ? e.message : 'Hiba történt.');
		} finally {
			organizeBusy = false;
		}
	}

	async function handleCreateAndAssign(title: string): Promise<boolean> {
		const pkg = organizingPkg;
		if (!pkg || organizeBusy) return false;
		organizeBusy = true;
		try {
			const created = await createCollectionApi(title);
			const itemKey = pkg.quizId;
			const current = collectionMemberships.get(itemKey) ?? [];
			await setItemCollectionsApi(itemKey, [...current, created.id]);
			collections = [...collections, { ...created, itemKeys: [itemKey] }];
			collectionsQ.touch();
			toast.success('Gyűjtemény létrehozva!', `Hozzáadva: ${pkg.title}`);
			return true;
		} catch (e) {
			toast.error('Nem sikerült létrehozni', e instanceof Error ? e.message : 'Hiba történt.');
			return false;
		} finally {
			organizeBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Feladataim | Leardy</title>
	<meta name="description" content="Saját és mentett tanulási anyagok gyűjteményekbe rendezve." />
</svelte:head>

<div class="flex items-stretch {searchFocus ? 'gap-0' : 'gap-2'}">
	<SearchInput
		bind:value={query}
		placeholder="Keresés cím alapján…"
		ariaLabel="Keresés a könyvtárban"
		onfocus={() => (searchFocus = true)}
		onblur={() => (searchFocus = false)}
	/>
	<div
		class="relative shrink-0 overflow-hidden transition-[width,opacity] duration-200 motion-reduce:transition-none"
		style:width={searchFocus ? '0px' : '46px'}
		style:opacity={searchFocus ? '0' : '1'}
	>
		<div class="grid h-full w-[46px] place-items-center">
			<IconButton
				ariaLabel="Szűrők és rendezés"
				size={46}
				disabled={searchFocus}
				onclick={() => (filterOpen = true)}
			>
				<SlidersHorizontal size={22} />
			</IconButton>
		</div>
		{#if activeFilterCount > 0}
			<span
				class="absolute -top-0.5 -right-0.5 grid size-5 place-items-center rounded-full bg-brand-500 text-[10px] font-extrabold text-white"
				aria-hidden="true"
			>
				{activeFilterCount}
			</span>
		{/if}
	</div>
	<div
		class="shrink-0 overflow-hidden transition-[width,opacity] duration-200 motion-reduce:transition-none"
		style:width={searchFocus ? '0px' : '46px'}
		style:opacity={searchFocus ? '0' : '1'}
	>
		<div class="grid h-full w-[46px] place-items-center">
			<IconButton
				ariaLabel="Hozzáadás: felfedezés vagy létrehozás"
				size={46}
				disabled={searchFocus}
				tutorialId="cards-add" onclick={() => { addOpen = true; tutorial?.signal('cards-add'); }}
			>
				<Plus size={22} />
			</IconButton>
		</div>
	</div>
</div>

<button
	type="button"
	onclick={() => (collectionsOpen = true)}
	aria-haspopup="dialog"
	aria-label="Gyűjtemény: {activeCollectionLabel}"
	class="mt-3 flex w-full items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 text-left transition hover:border-brand-300 hover:bg-stone-50 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 dark:border-white/10 dark:bg-stone-900 dark:hover:border-white/20 dark:hover:bg-white/5"
>
	<span
		class={[
			'grid size-9 shrink-0 place-items-center rounded-xl',
			collectionId
				? 'bg-brand-500 text-white'
				: 'bg-brand-50 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300'
		]}
		aria-hidden="true"
	>
		{#if collectionId}
			<FolderOpen size={18} />
		{:else}
			<Folder size={18} />
		{/if}
	</span>
	<span class="min-w-0 flex-1">
		<span class="block text-[11px] font-extrabold tracking-wider text-stone-400 uppercase dark:text-stone-500">
			Gyűjtemény
		</span>
		<span class="block truncate text-[14px] font-extrabold text-ink-900 dark:text-white">
			{activeCollectionLabel}{#if !loading} <span class="font-semibold text-stone-400 tabular-nums dark:text-stone-500">· {activeCollectionCount}</span>{/if}
		</span>
	</span>
	<ChevronDown size={17} class="shrink-0 text-stone-400 dark:text-stone-500" aria-hidden="true" />
</button>

<LibraryList
	loading={loading}
	libraryEmpty={library.length === 0}
	collectionFilterActive={collectionId !== ''}
	{visible}
	describe={(p) => describe(p, subjectId, levelId)}
	collectionCountFor={collectionCountForItem}
	onOrganize={(pkg) => (organizingPkg = pkg)}
	onNavigate={markFromLibrary}
/>

<CollectionsSheet
	open={collectionsOpen}
	onClose={() => (collectionsOpen = false)}
	{collections}
	selectedId={collectionId}
	totalCount={library.length}
	{unassignedCount}
	countFor={countForCollection}
	onSelect={(id) => {
		collectionId = id;
		collectionsOpen = false;
	}}
	onCreate={handleCreateCollection}
	onRename={handleRenameCollection}
	onDelete={handleDeleteCollection}
/>

<ItemCollectionsSheet
	open={organizingPkg !== null}
	itemTitle={organizingPkg?.title ?? ''}
	{collections}
	selectedIds={organizingPkg ? (collectionMemberships.get(organizingPkg.quizId) ?? []) : []}
	busy={organizeBusy}
	onClose={() => (organizingPkg = null)}
	onToggle={handleToggleItemCollection}
	onCreateAndAssign={handleCreateAndAssign}
/>

<AddSheet
	open={addOpen}
	onClose={() => (addOpen = false)}
	onDiscover={() => {
		addOpen = false;
		void goto('/kartyak/felfedezes');
	}}
	onCreate={() => {
		addOpen = false;
		openDeckSheet();
	}}
/>

<FilterSheet
	open={filterOpen}
	onClose={() => (filterOpen = false)}
	{filterSubjectTitle}
	{filterLevelLabel}
	{filterLevelTitle}
	{filterSortTitle}
	{activeFilterCount}
	{origin}
	onPickSubject={() => (fPicker = 'subject')}
	onPickLevel={() => (fPicker = 'level')}
	onPickSort={() => (fPicker = 'sort')}
	onOrigin={(v) => (origin = v)}
	onReset={resetFilters}
/>

<FilterPickerSheets
	{fPicker}
	onClose={() => (fPicker = null)}
	{subjectId}
	{levelId}
	{sortId}
	{libSubjects}
	{libLevels}
	{libCountBySubject}
	{libCountByLevel}
	{filterLevelLabel}
	onSelectSubject={(v) => {
		subjectId = v;
		fPicker = null;
	}}
	onSelectLevel={(v) => {
		levelId = v;
		fPicker = null;
	}}
	onSelectSort={(v) => {
		sortId = v;
		fPicker = null;
	}}
/>

<DeckSheet
	open={deckOpen}
	onClose={() => (deckOpen = false)}
	bind:dTitle
	bind:dDescription
	{dSubjectTitle}
	{dBusy}
	onPickSubject={() => (picker = 'subject')}
	onSave={saveDeck}
/>

<DeckPickerSheets
	{picker}
	onClose={() => (picker = null)}
	{dSubject}
	{subjects}
	onSubject={onDSubject}
/>
