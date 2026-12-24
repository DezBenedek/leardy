<script lang="ts">
	import { Check, Folder, FolderOpen, Inbox, Pencil, Plus, Shapes, Trash2, X } from '@lucide/svelte';
	import Sheet from '$lib/ui/Sheet.svelte';
	import type { Collection } from './collections-api';
	import { cardInput, optRowBtn, optTile } from './library-ui';

	interface Props {
		open: boolean;
		onClose: () => void;
		collections: Collection[];
		selectedId: string;
		totalCount: number;
		unassignedCount: number;
		countFor: (collectionId: string) => number;
		onSelect: (id: string) => void;
		onCreate: (title: string) => Promise<boolean>;
		onRename: (id: string, title: string) => Promise<boolean>;
		onDelete: (id: string) => Promise<void>;
	}

	let {
		open,
		onClose,
		collections,
		selectedId,
		totalCount,
		unassignedCount,
		countFor,
		onSelect,
		onCreate,
		onRename,
		onDelete
	}: Props = $props();

	let newTitle = $state('');
	let creating = $state(false);
	let editingId = $state<string | null>(null);
	let editTitle = $state('');
	let savingEdit = $state(false);
	let armDeleteId = $state<string | null>(null);
	let deletingId = $state<string | null>(null);
	let armTimer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		if (!open) {
			editingId = null;
			editTitle = '';
			armDeleteId = null;
			newTitle = '';
			clearTimeout(armTimer);
		}
		return () => clearTimeout(armTimer);
	});

	async function submitCreate(e?: Event) {
		e?.preventDefault();
		const title = newTitle.trim();
		if (!title || creating) return;
		creating = true;
		try {
			const ok = await onCreate(title);
			if (ok) newTitle = '';
		} finally {
			creating = false;
		}
	}

	function startEdit(c: Collection) {
		armDeleteId = null;
		editingId = c.id;
		editTitle = c.title;
	}

	function cancelEdit() {
		editingId = null;
		editTitle = '';
	}

	async function submitEdit(e?: Event) {
		e?.preventDefault();
		if (!editingId || savingEdit) return;
		const title = editTitle.trim();
		if (!title) return;
		savingEdit = true;
		try {
			const ok = await onRename(editingId, title);
			if (ok) {
				editingId = null;
				editTitle = '';
			}
		} finally {
			savingEdit = false;
		}
	}

	async function clickDelete(id: string) {
		if (deletingId) return;
		if (armDeleteId !== id) {
			armDeleteId = id;
			clearTimeout(armTimer);
			armTimer = setTimeout(() => {
				if (armDeleteId === id) armDeleteId = null;
			}, 4500);
			return;
		}
		clearTimeout(armTimer);
		deletingId = id;
		try {
			await onDelete(id);
			if (armDeleteId === id) armDeleteId = null;
		} finally {
			deletingId = null;
		}
	}

	function countLabel(n: number): string {
		return `${n} elem`;
	}
</script>

<Sheet {open} label="Gyűjtemények" title="Gyűjtemények" {onClose}>
	<p class="mt-1 text-[13px] text-stone-500 dark:text-stone-400">
		Rendszerezd a feladataidat külön gyűjteményekbe, hogy semmi ne keveredjen össze.
	</p>

	<ul class="-mx-1 mt-3 space-y-0.5">
		<li>
			<button
				type="button"
				aria-pressed={selectedId === ''}
				onclick={() => onSelect('')}
				class={[
					optRowBtn,
					selectedId === '' ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5'
				]}
			>
				<span class={optTile(selectedId === '')}><Shapes size={18} aria-hidden="true" /></span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Összes</span>
					<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">
						{countLabel(totalCount)}
					</span>
				</span>
				{#if selectedId === ''}
					<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
				{/if}
			</button>
		</li>

		{#if collections.length > 0 && unassignedCount > 0}
			<li>
				<button
					type="button"
					aria-pressed={selectedId === '__none__'}
					onclick={() => onSelect('__none__')}
					class={[
						optRowBtn,
						selectedId === '__none__' ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5'
					]}
				>
					<span class={optTile(selectedId === '__none__')}><Inbox size={18} aria-hidden="true" /></span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">Besorolatlan</span>
						<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">
							{countLabel(unassignedCount)}
						</span>
					</span>
					{#if selectedId === '__none__'}
						<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
					{/if}
				</button>
			</li>
		{/if}

		{#each collections as c (c.id)}
			{@const selected = selectedId === c.id}
			{@const armed = armDeleteId === c.id}
			{@const editing = editingId === c.id}
			<li>
				{#if editing}
					<form onsubmit={submitEdit} class="flex items-center gap-1.5 rounded-2xl bg-stone-50 p-2 dark:bg-white/5">
						<input
							type="text"
							bind:value={editTitle}
							maxlength={60}
							placeholder="Gyűjtemény neve"
							aria-label="Gyűjtemény új neve"
							class={cardInput}
						/>
						<button
							type="submit"
							disabled={savingEdit || !editTitle.trim()}
							aria-label="Név mentése"
							class="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500 text-white transition hover:bg-brand-600 disabled:opacity-50"
						>
							<Check size={17} strokeWidth={2.8} aria-hidden="true" />
						</button>
						<button
							type="button"
							onclick={cancelEdit}
							aria-label="Mégse"
							class="grid size-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-stone-200/70 dark:text-stone-400 dark:hover:bg-white/10"
						>
							<X size={17} aria-hidden="true" />
						</button>
					</form>
				{:else}
					<div
						class={[
							'flex items-center gap-1 rounded-2xl pr-1 transition',
							selected ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-stone-100 dark:hover:bg-white/5'
						]}
					>
						<button
							type="button"
							aria-pressed={selected}
							onclick={() => onSelect(c.id)}
							class="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl p-2.5 text-left transition active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
						>
							<span class={optTile(selected)}>
								{#if selected}
									<FolderOpen size={18} aria-hidden="true" />
								{:else}
									<Folder size={18} aria-hidden="true" />
								{/if}
							</span>
							<span class="min-w-0 flex-1">
								<span class="block truncate text-[15px] font-extrabold text-ink-900 dark:text-white">{c.title}</span>
								<span class="block text-[12px] font-medium text-stone-500 dark:text-stone-400">
									{countLabel(countFor(c.id))}
								</span>
							</span>
							{#if selected}
								<Check size={18} strokeWidth={3} class="shrink-0 text-brand-600 dark:text-white" aria-hidden="true" />
							{/if}
						</button>
						<button
							type="button"
							onclick={() => startEdit(c)}
							aria-label="Átnevezés: {c.title}"
							title="Átnevezés"
							class="grid size-9 shrink-0 place-items-center rounded-xl text-stone-400 transition hover:bg-stone-200/70 hover:text-ink-900 dark:text-stone-500 dark:hover:bg-white/10 dark:hover:text-white"
						>
							<Pencil size={15} aria-hidden="true" />
						</button>
						<button
							type="button"
							disabled={deletingId === c.id}
							onclick={() => void clickDelete(c.id)}
							aria-label={armed ? `Törlés megerősítése: ${c.title}` : `Törlés: ${c.title}`}
							title={armed ? 'Koppints újra a törléshez' : 'Törlés'}
							class={[
								'grid size-9 shrink-0 place-items-center rounded-xl transition disabled:opacity-50',
								armed
									? 'bg-red-500 text-white hover:bg-red-600'
									: 'text-stone-400 hover:bg-red-50 hover:text-red-600 dark:text-stone-500 dark:hover:bg-red-500/15 dark:hover:text-red-400'
							]}
						>
							{#if armed}
								<Check size={16} strokeWidth={3} aria-hidden="true" />
							{:else}
								<Trash2 size={15} aria-hidden="true" />
							{/if}
						</button>
					</div>
				{/if}
			</li>
		{/each}
	</ul>

	{#if collections.length === 0}
		<p class="mt-3 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-[12px] font-medium text-stone-500 dark:bg-white/5 dark:text-stone-400">
			Még nincs gyűjteményed. Hozz létre egyet lent, például: „Töri TZ” vagy „Angol érettségi”.
		</p>
	{/if}

	<form onsubmit={submitCreate} class="mt-4 flex items-center gap-2 border-t border-stone-200 pt-4 dark:border-white/10">
		<input
			type="text"
			bind:value={newTitle}
			maxlength={60}
			placeholder="Új gyűjtemény neve…"
			aria-label="Új gyűjtemény neve"
			class={cardInput}
		/>
		<button
			type="submit"
			disabled={creating || !newTitle.trim()}
			aria-label="Gyűjtemény létrehozása"
			class="inline-flex h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-brand-500 px-3.5 text-sm font-bold text-white transition hover:bg-brand-600 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none"
		>
			<Plus size={17} strokeWidth={2.6} aria-hidden="true" />
			<span class="hidden sm:inline">Létrehozás</span>
		</button>
	</form>
</Sheet>
