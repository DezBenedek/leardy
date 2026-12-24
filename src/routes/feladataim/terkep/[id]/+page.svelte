<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		ArrowDown,
		ArrowLeft,
		ArrowUp,
		Eye,
		EyeOff,
		ListTree,
		Network,
		Plus,
		RotateCcw,
		Save,
		Settings2,
		Trash2
	} from '@lucide/svelte';
	import { mutationFetch } from '$lib/platform/mutation-fetch';
	import { privateFetch } from '$lib/content/offline-api';
	import type { Subject } from '$lib/curriculum/curriculum';
	import {
		addChildNode,
		countMindmapNodes,
		createDefaultMindmap,
		findParent,
		listStudyNodeIds,
		MAX_NODE_NOTE_LEN,
		MAX_NODE_TEXT_LEN,
		moveSibling,
		removeNode,
		updateNodeContent,
		type MindmapNode
	} from '$lib/mindmap/mindmap';
	import { invalidate } from '$lib/state/query.svelte';
	import { toast } from '$lib/state/toast.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Drawer from '$lib/components/Drawer.svelte';
	import SubjectPicker from '$lib/components/SubjectPicker.svelte';
	import MindmapCanvas from '$lib/components/mindmap/MindmapCanvas.svelte';
	import MindmapTree from '$lib/components/mindmap/MindmapTree.svelte';
	import Button from '$lib/ui/Button.svelte';
	import EmptyState from '$lib/ui/EmptyState.svelte';
	import IconButton from '$lib/ui/IconButton.svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import Skeleton from '$lib/ui/Skeleton.svelte';

	interface MindmapRecord {
		id: string;
		title: string;
		description: string;
		subjectId: string | null;
		subjectTitle: string;
		root: MindmapNode;
	}

	const id = $derived(page.params.id ?? '');
	let loading = $state(true);
	let loadError = $state(false);
	let meta = $state<MindmapRecord | null>(null);
	let root = $state<MindmapNode>(createDefaultMindmap(''));
	let subjects = $state<Subject[]>([]);

	let viewMode = $state<'tree' | 'canvas'>('tree');
	let quizMode = $state(false);
	let revealedIds = $state(new Set<string>());
	let knownIds = $state(new Set<string>());
	let collapsedIds = $state(new Set<string>());

	let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let saveTimer: ReturnType<typeof setTimeout> | undefined;

	// Csomópont-szerkesztő Sheet
	let editingNode = $state<MindmapNode | null>(null);
	let nodeText = $state('');
	let nodeNote = $state('');
	let newChildText = $state('');

	// Gyors alpont-hozzáadó Sheet
	let quickAddParentId = $state<string | null>(null);
	let quickAddText = $state('');

	// Beállítások Drawer
	let settingsOpen = $state(false);
	let deleteOpen = $state(false);
	let savingMeta = $state(false);
	let dTitle = $state('');
	let dDescription = $state('');
	let dSubjectId = $state('');

	const inputCls =
		'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-ink-900 outline-none transition placeholder:text-stone-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 motion-reduce:transition-none dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-stone-500';

	let nodeCount = $derived(countMindmapNodes(root));
	let studyIds = $derived(listStudyNodeIds(root));
	let revealedCount = $derived(studyIds.filter((nid) => revealedIds.has(nid)).length);
	let editParentInfo = $derived(editingNode ? findParent(root, editingNode.id) : null);

	$effect(() => {
		const mid = id;
		if (!mid) return;
		loading = true;
		loadError = false;
		void (async () => {
			try {
				const [mRes, sRes] = await Promise.all([
					privateFetch(`/api/mindmaps/${encodeURIComponent(mid)}`),
					fetch('/api/browse')
				]);
				if (!mRes.ok) throw new Error('http');
				const mj = await mRes.json();
				const rec = mj.mindmap as MindmapRecord | undefined;
				if (!rec) {
					loadError = true;
					return;
				}
				meta = rec;
				root = rec.root;
				dTitle = rec.title;
				dDescription = rec.description ?? '';
				dSubjectId = rec.subjectId ?? '';
				if (sRes.ok) {
					const sj = await sRes.json();
					subjects = sj.subjects ?? [];
				}
			} catch {
				loadError = true;
			} finally {
				loading = false;
			}
		})();
		return () => clearTimeout(saveTimer);
	});

	function scheduleSave(nextRoot: MindmapNode) {
		root = nextRoot;
		saveState = 'saving';
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => void persistTree(nextRoot), 350);
	}

	async function persistTree(tree: MindmapNode) {
		try {
			const res = await mutationFetch(`/api/mindmaps/${encodeURIComponent(id)}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ root: tree })
			});
			if (!res.ok) throw new Error('save');
			saveState = 'saved';
			invalidate('mindmaps');
		} catch {
			saveState = 'error';
			toast.error('Nem sikerült menteni', 'Ellenőrizd a kapcsolatot, és próbáld újra!');
		}
	}

	function toggleCollapse(nid: string) {
		const next = new Set(collapsedIds);
		if (next.has(nid)) next.delete(nid);
		else next.add(nid);
		collapsedIds = next;
	}

	function toggleQuizMode() {
		quizMode = !quizMode;
		if (quizMode) {
			revealedIds = new Set();
			knownIds = new Set();
			collapsedIds = new Set();
		}
	}

	function revealNode(nid: string) {
		const next = new Set(revealedIds);
		next.add(nid);
		revealedIds = next;
		const nextKnown = new Set(knownIds);
		nextKnown.add(nid);
		knownIds = nextKnown;
	}

	function revealAll() {
		revealedIds = new Set(studyIds);
	}

	function hideAll() {
		revealedIds = new Set();
		knownIds = new Set();
	}

	function openEditNode(node: MindmapNode) {
		editingNode = node;
		nodeText = node.text;
		nodeNote = node.note ?? '';
		newChildText = '';
	}

	function saveEditNode(e?: Event) {
		e?.preventDefault();
		if (!editingNode) return;
		const text = nodeText.trim();
		if (!text) return;
		const next = updateNodeContent(root, editingNode.id, { text, note: nodeNote });
		scheduleSave(next);
		editingNode = null;
	}

	function addChildFromEdit(e?: Event) {
		e?.preventDefault();
		if (!editingNode) return;
		const text = newChildText.trim();
		if (!text) return;
		const res = addChildNode(root, editingNode.id, text);
		if (!res) {
			toast.warning('Elérted a korlátot', 'Ide már nem adható hozzá új alpont.');
			return;
		}
		const expanded = new Set(collapsedIds);
		expanded.delete(editingNode.id);
		collapsedIds = expanded;
		scheduleSave(res.root);
		newChildText = '';
	}

	function moveEditing(delta: -1 | 1) {
		if (!editingNode) return;
		scheduleSave(moveSibling(root, editingNode.id, delta));
	}

	function deleteEditing() {
		if (!editingNode || editingNode.id === 'root') return;
		scheduleSave(removeNode(root, editingNode.id));
		editingNode = null;
	}

	function openQuickAdd(parentId: string) {
		quickAddParentId = parentId;
		quickAddText = '';
	}

	function submitQuickAdd(e?: Event) {
		e?.preventDefault();
		if (!quickAddParentId) return;
		const text = quickAddText.trim();
		if (!text) return;
		const res = addChildNode(root, quickAddParentId, text);
		if (!res) {
			toast.warning('Elérted a korlátot', 'Ide már nem adható hozzá új alpont.');
			return;
		}
		const expanded = new Set(collapsedIds);
		expanded.delete(quickAddParentId);
		collapsedIds = expanded;
		scheduleSave(res.root);
		quickAddText = '';
		quickAddParentId = null;
	}

	async function saveMeta() {
		const title = dTitle.trim();
		if (!title) {
			toast.warning('Hiányzik a cím', 'Add meg a gondolattérkép címét!');
			return;
		}
		if (savingMeta) return;
		savingMeta = true;
		try {
			const res = await mutationFetch(`/api/mindmaps/${encodeURIComponent(id)}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					title,
					description: dDescription.trim(),
					subjectId: dSubjectId || null
				})
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Nem sikerült menteni.');
			const subjTitle = subjects.find((s) => s.id === dSubjectId)?.title ?? '';
			if (meta) meta = { ...meta, title, description: dDescription.trim(), subjectId: dSubjectId || null, subjectTitle: subjTitle };
			invalidate('mindmaps');
			settingsOpen = false;
			toast.success('Beállítások mentve.');
		} catch (e) {
			toast.error('Hiba történt', e instanceof Error ? e.message : 'Nem sikerült menteni.');
		} finally {
			savingMeta = false;
		}
	}

	async function confirmDelete() {
		try {
			const res = await mutationFetch(`/api/mindmaps/${encodeURIComponent(id)}`, {
				method: 'DELETE'
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(j.error ?? 'Nem sikerült törölni.');
			invalidate('mindmaps');
			invalidate('collections');
			toast.success('Gondolattérkép törölve.');
			void goto(resolve('/kartyak'));
		} catch (e) {
			toast.error('Nem sikerült törölni', e instanceof Error ? e.message : 'Hiba történt.');
		} finally {
			deleteOpen = false;
		}
	}

	function goBack() {
		void goto(resolve('/kartyak'));
	}
</script>

<svelte:head>
	<title>{meta ? `${meta.title}: Gondolattérkép` : 'Gondolattérkép'} | Leardy</title>
</svelte:head>

{#if loading}
	<div role="status" aria-label="Betöltés" class="grid gap-3">
		<Skeleton cls="h-9 w-2/3 rounded-lg" />
		<Skeleton cls="h-10 rounded-2xl" />
		<Skeleton cls="h-48 rounded-[22px]" />
		<span class="sr-only">Betöltés…</span>
	</div>
{:else if loadError || !meta}
	<EmptyState title="Nem található" description="Ezt a gondolattérképet törölték, vagy nincs hozzáférésed." />
	<div class="mt-4 flex justify-center">
		<Button href="/kartyak">Vissza a Feladataimhoz</Button>
	</div>
{:else}
	<div class="flex items-center gap-2">
		<IconButton ariaLabel="Vissza a Feladataimhoz" size={44} onclick={goBack}>
			<ArrowLeft size={21} />
		</IconButton>
		<div class="min-w-0 flex-1">
			<h1 class="font-display truncate text-[22px] leading-tight font-extrabold tracking-tight text-ink-900 dark:text-white">
				{meta.title}
			</h1>
			<p class="truncate text-[13px] font-medium text-stone-500 dark:text-stone-400">
				Gondolattérkép{#if meta.subjectTitle} · {meta.subjectTitle}{/if} · {nodeCount} pont{#if saveState === 'saving'} · Mentés…{:else if saveState === 'saved'} · Mentve{/if}
			</p>
		</div>
		<IconButton ariaLabel="Gondolattérkép beállításai" size={44} onclick={() => (settingsOpen = true)}>
			<Settings2 size={20} />
		</IconButton>
	</div>

	<div class="mt-4 flex flex-wrap items-center gap-2">
		<div
			role="group"
			aria-label="Nézet"
			class="inline-grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1 dark:bg-white/10"
		>
			<button
				type="button"
				aria-pressed={viewMode === 'tree'}
				onclick={() => (viewMode = 'tree')}
				class={[
					'inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[13px] transition',
					viewMode === 'tree'
						? 'bg-white font-extrabold text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white'
						: 'font-semibold text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
				]}
			>
				<ListTree size={15} aria-hidden="true" /> Fa
			</button>
			<button
				type="button"
				aria-pressed={viewMode === 'canvas'}
				onclick={() => (viewMode = 'canvas')}
				class={[
					'inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[13px] transition',
					viewMode === 'canvas'
						? 'bg-white font-extrabold text-ink-900 shadow-sm dark:bg-stone-800 dark:text-white'
						: 'font-semibold text-stone-500 hover:text-ink-900 dark:text-stone-400 dark:hover:text-white'
				]}
			>
				<Network size={15} aria-hidden="true" /> Térkép
			</button>
		</div>

		<button
			type="button"
			aria-pressed={quizMode}
			disabled={studyIds.length === 0}
			onclick={toggleQuizMode}
			class={[
				'ml-auto inline-flex h-[38px] items-center gap-1.5 rounded-2xl border px-3.5 text-[13px] font-bold transition active:scale-[0.98] disabled:opacity-45 motion-reduce:transition-none',
				quizMode
					? 'border-brand-500 bg-brand-500 text-white'
					: 'border-stone-200 bg-white text-ink-900 hover:border-brand-300 dark:border-white/10 dark:bg-stone-900 dark:text-white'
			]}
		>
			{#if quizMode}
				<Eye size={15} aria-hidden="true" /> Kikérdezés be
			{:else}
				<EyeOff size={15} aria-hidden="true" /> Kikérdezés
			{/if}
		</button>
	</div>

	{#if quizMode && studyIds.length > 0}
		<div class="mt-3 flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 dark:border-white/10 dark:bg-stone-900">
			<span class="text-[13px] font-bold text-ink-900 tabular-nums dark:text-white">
				{revealedCount}/{studyIds.length} felfedve
			</span>
			<div class="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-white/10">
				<div
					class="h-full rounded-full bg-emerald-500 transition-all duration-300"
					style:width={`${Math.round((revealedCount / studyIds.length) * 100)}%`}
				></div>
			</div>
			{#if revealedCount < studyIds.length}
				<button
					type="button"
					onclick={revealAll}
					class="text-[12px] font-bold text-brand-600 hover:underline dark:text-brand-300"
				>
					Mind
				</button>
			{:else}
				<button
					type="button"
					onclick={hideAll}
					class="inline-flex items-center gap-1 text-[12px] font-bold text-brand-600 hover:underline dark:text-brand-300"
				>
					<RotateCcw size={13} aria-hidden="true" /> Újra
				</button>
			{/if}
		</div>
	{/if}

	<div class="mt-4">
		{#if viewMode === 'tree'}
			<MindmapTree
				node={root}
				{quizMode}
				{revealedIds}
				{knownIds}
				{collapsedIds}
				onToggleCollapse={toggleCollapse}
				onReveal={revealNode}
				onEdit={openEditNode}
				onQuickAdd={openQuickAdd}
			/>
		{:else}
			<MindmapCanvas
				{root}
				{quizMode}
				{revealedIds}
				{knownIds}
				onReveal={revealNode}
				onEdit={openEditNode}
				onQuickAdd={openQuickAdd}
			/>
		{/if}
	</div>

	{#if !quizMode && studyIds.length === 0}
		<p class="mt-3 px-1 text-center text-[13px] text-stone-500 dark:text-stone-400">
			Koppints a főtéma <strong class="text-ink-900 dark:text-white">+</strong> gombjára az első ágak hozzáadásához!
		</p>
	{/if}
{/if}

<Sheet open={quickAddParentId !== null} label="Új alpont" title="Új alpont" onClose={() => (quickAddParentId = null)}>
	<form onsubmit={submitQuickAdd} class="mt-2 space-y-3">
		<input
			type="text"
			bind:value={quickAddText}
			maxlength={MAX_NODE_TEXT_LEN}
			placeholder="Pl. Okok, Főszereplők, Képlet…"
			aria-label="Alpont szövege"
			class={inputCls}
		/>
		<Button type="submit" block size="lg" disabled={!quickAddText.trim()}>
			<Plus size={17} /> Hozzáadás
		</Button>
	</form>
</Sheet>

<Sheet open={editingNode !== null} label="Elem szerkesztése" title="Elem szerkesztése" onClose={() => (editingNode = null)}>
	{#if editingNode}
		<form onsubmit={saveEditNode} class="mt-2 space-y-3">
			<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="mm-node-text">
				Szöveg
				<input id="mm-node-text" bind:value={nodeText} maxlength={MAX_NODE_TEXT_LEN} class="mt-1.5 {inputCls}" />
			</label>
			<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="mm-node-note">
				Jegyzet <span class="font-normal text-stone-400">(nem kötelező)</span>
				<textarea id="mm-node-note" bind:value={nodeNote} maxlength={MAX_NODE_NOTE_LEN} rows={3} placeholder="Rövid magyarázat vagy évszám…" class="mt-1.5 {inputCls} resize-none"></textarea>
			</label>
			<Button type="submit" block size="lg" disabled={!nodeText.trim()}>
				<Save size={17} /> Mentés
			</Button>
		</form>

		<form onsubmit={addChildFromEdit} class="mt-4 flex items-center gap-2 border-t border-stone-200 pt-4 dark:border-white/10">
			<input
				type="text"
				bind:value={newChildText}
				maxlength={MAX_NODE_TEXT_LEN}
				placeholder="Új alpont ehhez…"
				aria-label="Új alpont"
				class={inputCls}
			/>
			<button
				type="submit"
				disabled={!newChildText.trim()}
				aria-label="Alpont hozzáadása"
				class="grid size-[42px] shrink-0 place-items-center rounded-xl bg-brand-500 text-white transition hover:bg-brand-600 disabled:opacity-45"
			>
				<Plus size={18} strokeWidth={2.5} aria-hidden="true" />
			</button>
		</form>

		{#if editingNode.id !== 'root'}
			<div class="mt-3 flex items-center gap-2">
				<Button
					variant="outline"
					size="sm"
					disabled={!editParentInfo || editParentInfo.index === 0}
					onclick={() => moveEditing(-1)}
				>
					<ArrowUp size={15} /> Feljebb
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={!editParentInfo || editParentInfo.index >= editParentInfo.parent.children.length - 1}
					onclick={() => moveEditing(1)}
				>
					<ArrowDown size={15} /> Lejjebb
				</Button>
				<div class="flex-1"></div>
				<Button variant="outline" size="sm" onclick={deleteEditing}>
					<Trash2 size={15} /> Törlés
				</Button>
			</div>
		{/if}
	{/if}
</Sheet>

<Drawer open={settingsOpen} label="Gondolattérkép beállításai" title="Beállítások" onClose={() => (settingsOpen = false)}>
	<div class="mt-2 space-y-3">
		<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="mm-title">
			Cím
			<input id="mm-title" bind:value={dTitle} maxlength={80} class="mt-1.5 {inputCls}" />
		</label>
		<label class="block text-[13px] font-semibold text-ink-900 dark:text-white" for="mm-desc">
			Leírás <span class="font-normal text-stone-400">(nem kötelező)</span>
			<textarea id="mm-desc" bind:value={dDescription} maxlength={500} rows={3} class="mt-1.5 {inputCls} resize-none"></textarea>
		</label>
		<SubjectPicker {subjects} bind:value={dSubjectId} placeholder="Nincs kiválasztva" />
		<Button block size="lg" disabled={savingMeta} onclick={() => void saveMeta()}>
			<Save size={17} /> {savingMeta ? 'Mentés…' : 'Mentés'}
		</Button>
		<div class="border-t border-stone-200 pt-4 dark:border-white/10">
			<Button variant="outline" block onclick={() => (deleteOpen = true)}>
				<Trash2 size={16} /> Gondolattérkép törlése
			</Button>
		</div>
	</div>
</Drawer>

<ConfirmDialog
	open={deleteOpen}
	title="Törlöd a gondolattérképet?"
	description="A gondolattérkép és az összes pontja véglegesen törlődik."
	confirmLabel="Térkép törlése"
	onConfirm={() => void confirmDelete()}
	onCancel={() => (deleteOpen = false)}
/>
