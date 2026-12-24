<script lang="ts">
	import { getTutorial } from '$lib/tutorial/controller.svelte';
	import { mutationFetch } from '$lib/platform/mutation-fetch';
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import {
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
	import Chip from '$lib/ui/Chip.svelte';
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
	import { describe, LIB_SORT_KEY, loadLibSort, markFromLibrary } from './library-format';
	import {
		type FeladatItem,
		type FeladatKind,
		fetchMindmapsRaw,
		fetchPersonalQuizzesRaw,
		type MindmapSummary,
		mindmapToFeladatItem,
		packageToFeladatItem,
		type PersonalQuizSummary,
		quizToFeladatItem
	} from './library-items';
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
	const pquizQ = new Query<PersonalQuizSummary[]>();
	const mindmapQ = new Query<MindmapSummary[]>();
	const collectionsQ = new Query<Collection[]>();

	// Első paint előtti előtöltés: visszalépéskor rögtön adat, skeleton nélkül.
	untrack(() => {
		subjectsQ.prime('subjects', SUBJECTS_STALE);
		levelsQ.prime(subjectId ? `levels:${subjectId}` : null, LEVELS_STALE);
		libraryQ.prime('library', LIB_STALE);
		pquizQ.prime('personal-quizzes', LIB_STALE);
		mindmapQ.prime('mindmaps', LIB_STALE);
		collectionsQ.prime('collections', COL_STALE);
	});

	let subjects = $derived(subjectsQ.data ?? []);
	let levels = $derived(levelsQ.data ?? []);
	let library = $derived(libraryQ.data ?? []);
	let personalQuizzes = $derived(pquizQ.data ?? []);
	let mindmaps = $derived(mindmapQ.data ?? []);
	let collections = $state<Collection[]>([]);
	$effect(() => {
		if (collectionsQ.data) collections = collectionsQ.data;
	});
	let loading = $derived(libraryQ.loading && pquizQ.loading && mindmapQ.loading);

	let allItems = $derived<FeladatItem[]>([
		...library.map((p) => packageToFeladatItem(p, (pkg) => describe(pkg, subjectId, levelId))),
		...personalQuizzes.map((q) => quizToFeladatItem(q, subjectId)),
		...mindmaps.map((m) => mindmapToFeladatItem(m, subjectId))
	]);
	let availableKindCount = $derived(new Set(allItems.map((item) => item.kind)).size);
	let kindFilter = $state<'all' | FeladatKind>('all');

	let allItemKeys = $derived(new Set(allItems.map((i) => i.key)));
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
		allItems.filter((i) => (collectionMemberships.get(i.key)?.length ?? 0) === 0).length
	);
	let activeCollection = $derived(collections.find((c) => c.id === collectionId) ?? null);
	let activeCollectionLabel = $derived(
		collectionId === '__none__'
			? 'Besorolatlan'
			: activeCollection?.title ?? 'Összes'
	);
	function countForCollection(id: string): number {
		const col = collections.find((c) => c.id === id);
		if (!col) return 0;
		return col.itemKeys.filter((k) => allItemKeys.has(k)).length;
	}
	function collectionCountForItem(itemKey: string): number {
		return collectionMemberships.get(itemKey)?.length ?? 0;
	}

	let collectionsOpen = $state(false);
	let organizingItem = $state<FeladatItem | null>(null);
	let organizeBusy = $state(false);

	/** A lenyílókban csak olyan tantárgy/tananyag szerepel, amihez van elem. */
	let libSubjects = $derived(subjects.filter((s) => allItems.some((i) => i.subjectId === s.id)));
	let libLevels = $derived(
		levels.filter((l) =>
			allItems.some((i) => i.levelId === l.id && (!i.subjectId || i.subjectId === subjectId))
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

	/** Elemszám tantárgyanként és tananyagonként a szűrő-drawer felirataihoz. */
	let libCountBySubject = $derived.by(() => {
		const m = new Map<string, number>();
		for (const i of allItems) {
			if (!i.subjectId) continue;
			m.set(i.subjectId, (m.get(i.subjectId) ?? 0) + 1);
		}
		return m;
	});
	let libCountByLevel = $derived.by(() => {
		const m = new Map<string, number>();
		for (const i of allItems) {
			if (!i.levelId) continue;
			m.set(i.levelId, (m.get(i.levelId) ?? 0) + 1);
		}
		return m;
	});

	function resetFilters() {
		subjectId = '';
		levelId = '';
		origin = 'all';
		kindFilter = 'all';
		sortId = 'recent';
	}

	/** Szűrés a Feladataim listára (gyűjtemény + típus + eredet + kereső + tantárgy/szint). */
	let filtered = $derived(
		allItems.filter((item) => {
			if (collectionId === '__none__') {
				if ((collectionMemberships.get(item.key)?.length ?? 0) > 0) return false;
			} else if (collectionId) {
				if (!activeCollection?.itemKeys.includes(item.key)) return false;
			}
			if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
			if (origin === 'mine' && !item.mine) return false;
			if (origin === 'saved' && item.mine) return false;
			const q = normHu(query.trim());
			if (q && !item.searchHaystack.includes(q)) return false;
			if (item.mine && !item.subjectId) return true;
			if (subjectId && item.subjectId !== subjectId) return false;
			if (levelId && item.levelId !== levelId) return false;
			return true;
		})
	);

	let visible = $derived.by(() => {
		const list = [...filtered];
		if (sortId === 'name') {
			list.sort((a, b) => a.title.localeCompare(b.title, 'hu'));
		} else if (sortId === 'cards') {
			list.sort((a, b) => b.itemCount - a.itemCount || a.title.localeCompare(b.title, 'hu'));
		} else {
			const opened = loadDeckOpened();
			list.sort((a, b) => {
				const ta = opened[a.key] ?? a.updatedAt * 1000;
				const tb = opened[b.key] ?? b.updatedAt * 1000;
				if (ta !== tb) return tb - ta;
				return a.title.localeCompare(b.title, 'hu');
			});
		}
		return list;
	});

	// Nézet + új elem (kártya, kvíz vagy gondolattérkép)
	let deckOpen = $state(false);
	let createKind = $state<FeladatKind>('cards');
	let picker = $state<'subject' | null>(null);
	let dTitle = $state('');
	let dDescription = $state('');
	let dSubject = $state('');
	let dBusy = $state(false);

	let dSubjectTitle = $derived(subjects.find((s) => s.id === dSubject)?.title ?? '');

	function openCreateSheet(kind: FeladatKind) {
		createKind = kind;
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

	async function assignToActiveCollection(newKey: string) {
		if (!collectionId || collectionId === '__none__' || !activeCollection) return;
		try {
			await setItemCollectionsApi(newKey, [collectionId]);
			collections = collections.map((c) =>
				c.id === collectionId && !c.itemKeys.includes(newKey)
					? { ...c, itemKeys: [...c.itemKeys, newKey] }
					: c
			);
			collectionsQ.touch();
		} catch {
			// az elem létrejött, a besorolás később módosítható
		}
	}

	async function saveNewItem() {
		const title = dTitle.trim();
		if (!title) {
			toast.warning('Hiányzik a cím', 'Add meg a címet!');
			return;
		}
		if (dBusy) return;
		dBusy = true;
		try {
			if (createKind === 'quiz') {
				const res = await mutationFetch('/api/personal-quizzes', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						title,
						description: dDescription.trim(),
						subjectId: dSubject || undefined
					})
				});
				const j = await res.json().catch(() => ({}));
				if (!res.ok) throw new Error(j.error ?? 'Hiba történt.');
				await assignToActiveCollection(`pquiz:${j.id}`);
				toast.success('Kvíz létrehozva!', 'Add hozzá az első kérdéseket.');
				deckOpen = false;
				pquizQ.touch();
				void goto(`/feladataim/kviz/${encodeURIComponent(j.id)}/edit`);
				return;
			}
			if (createKind === 'mindmap') {
				const res = await mutationFetch('/api/mindmaps', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						title,
						description: dDescription.trim(),
						subjectId: dSubject || undefined
					})
				});
				const j = await res.json().catch(() => ({}));
				if (!res.ok) throw new Error(j.error ?? 'Hiba történt.');
				await assignToActiveCollection(`mindmap:${j.id}`);
				toast.success('Gondolattérkép létrehozva!', 'Koppints a + gombra az ágakhoz.');
				deckOpen = false;
				mindmapQ.touch();
				void goto(`/feladataim/terkep/${encodeURIComponent(j.id)}`);
				return;
			}
			const res = await mutationFetch('/api/decks', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title,
					description: dDescription.trim(),
					kind: 'cards',
					subjectId: dSubject || undefined
				})
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Hiba történt.');
			if (j.id) await assignToActiveCollection(`deck:${j.id}`);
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
		pquizQ.load('personal-quizzes', fetchPersonalQuizzesRaw, LIB_TTL, LIB_STALE);
	});

	$effect(() => {
		mindmapQ.load('mindmaps', fetchMindmapsRaw, LIB_TTL, LIB_STALE);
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
		const item = organizingItem;
		if (!item || organizeBusy) return;
		const itemKey = item.key;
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
		const item = organizingItem;
		if (!item || organizeBusy) return false;
		organizeBusy = true;
		try {
			const created = await createCollectionApi(title);
			const itemKey = item.key;
			const current = collectionMemberships.get(itemKey) ?? [];
			await setItemCollectionsApi(itemKey, [...current, created.id]);
			collections = [...collections, { ...created, itemKeys: [itemKey] }];
			collectionsQ.touch();
			toast.success('Gyűjtemény létrehozva!', `Hozzáadva: ${item.title}`);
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
	<div
		class="relative shrink-0 overflow-hidden transition-[width,opacity] duration-200 motion-reduce:transition-none"
		style:width={searchFocus ? '0px' : '46px'}
		style:opacity={searchFocus ? '0' : '1'}
	>
		<div class="grid h-full w-[46px] place-items-center">
			<IconButton
				ariaLabel="Gyűjtemény: {activeCollectionLabel}"
				title="Gyűjtemény: {activeCollectionLabel}"
				size={46}
				disabled={searchFocus}
				onclick={() => (collectionsOpen = true)}
			>
				{#if collectionId}
					<FolderOpen size={22} />
				{:else}
					<Folder size={22} />
				{/if}
			</IconButton>
		</div>
		{#if collectionId}
			<span
				class="pointer-events-none absolute top-0.5 right-0.5 size-2.5 rounded-full bg-brand-500 ring-2 ring-white dark:ring-stone-950"
				aria-hidden="true"
			></span>
		{/if}
	</div>
	<SearchInput
		bind:value={query}
		placeholder="Keresés…"
		ariaLabel="Keresés a Feladataim között"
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

{#if availableKindCount > 1}
	<div class="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Típus szűrő">
		{#each [{ id: 'all', label: 'Mind' }, { id: 'cards', label: 'Kártya' }, { id: 'quiz', label: 'Kvíz' }, { id: 'mindmap', label: 'Térkép' }] as t (t.id)}
			<Chip selected={kindFilter === t.id} onclick={() => (kindFilter = t.id as typeof kindFilter)}>
				{t.label}
			</Chip>
		{/each}
	</div>
{/if}

<LibraryList
	loading={loading}
	libraryEmpty={allItems.length === 0}
	collectionFilterActive={collectionId !== ''}
	collectionTitle={collectionId ? activeCollectionLabel : ''}
	{visible}
	collectionCountFor={collectionCountForItem}
	onOrganize={(item) => (organizingItem = item)}
	onNavigate={markFromLibrary}
/>

<CollectionsSheet
	open={collectionsOpen}
	onClose={() => (collectionsOpen = false)}
	{collections}
	selectedId={collectionId}
	totalCount={allItems.length}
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
	open={organizingItem !== null}
	itemTitle={organizingItem?.title ?? ''}
	{collections}
	selectedIds={organizingItem ? (collectionMemberships.get(organizingItem.key) ?? []) : []}
	busy={organizeBusy}
	onClose={() => (organizingItem = null)}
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
	onCreate={(kind) => {
		addOpen = false;
		openCreateSheet(kind);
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
	kind={createKind}
	onClose={() => (deckOpen = false)}
	bind:dTitle
	bind:dDescription
	{dSubjectTitle}
	{dBusy}
	onPickSubject={() => (picker = 'subject')}
	onSave={saveNewItem}
/>

<DeckPickerSheets
	{picker}
	onClose={() => (picker = null)}
	{dSubject}
	{subjects}
	onSubject={onDSubject}
/>
