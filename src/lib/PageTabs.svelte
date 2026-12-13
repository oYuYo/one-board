<script lang="ts">
	interface PageItem {
		id: number;
		label: string;
	}

	interface Props {
		pages: PageItem[];
		currentId: number | undefined;
		disabled?: boolean;
		onselect: (id: number) => void;
		onadd: () => void;
		onremove: () => void;
	}

	let { pages, currentId, disabled = false, onselect, onadd, onremove }: Props = $props();
</script>

<div class="page-tabs" role="tablist">
	{#each pages as page (page.id)}
		<button
			type="button"
			role="tab"
			class="page-tab"
			class:active={page.id === currentId}
			aria-selected={page.id === currentId}
			onclick={() => onselect(page.id)}
		>
			{page.label}
		</button>
	{/each}
	<button
		type="button"
		class="page-action"
		aria-label="ページを追加"
		title="ページを追加"
		{disabled}
		onclick={onadd}
	>
		+
	</button>
	<button
		type="button"
		class="page-action"
		aria-label="ページを削除"
		title="ページを削除"
		disabled={disabled || pages.length <= 1}
		onclick={onremove}
	>
		-
	</button>
</div>

<style>
	.page-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: center;
		margin-bottom: 16px;
		padding: 0 12px;
	}
	.page-tab {
		max-width: 12em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		background-color: #fff;
		color: #333;
		border: 1px solid #ccc;
		padding: 6px 12px;
		border-radius: 4px;
		cursor: pointer;
	}
	.page-tab.active {
		border-color: #4d4dff;
		color: #4d4dff;
		font-weight: bold;
	}
	.page-action {
		min-width: 2.2em;
		background-color: #fff;
		color: #333;
		border: 1px solid #ccc;
		padding: 6px 10px;
		border-radius: 4px;
		cursor: pointer;
		font-weight: bold;
	}
	.page-action:disabled {
		color: #bbb;
		cursor: not-allowed;
	}
</style>
