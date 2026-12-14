<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { db, type Drawing, type Memo } from '#lib/db.js';
	import { createAutosave, type SaveStatus } from '#lib/autosave.js';
	import PageTabs from '#lib/PageTabs.svelte';

	let activeTab = $state<'text' | 'canvas'>('text');
	let isLoading = $state(true);
	let loadFailed = $state(false);
	let saveStatus = $state<SaveStatus>('idle');

	// ---- テキストメモ ----
	let memos = $state<Memo[]>([]);
	let currentMemoId = $state<number>();
	const memoIndex = $derived(memos.findIndex((m) => m.id === currentMemoId));
	// 変更があって未保存のメモの id(保存先を「編集したページ」に限定するため)
	// 画面の表示には使わないので、リアクティブにはしない
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const dirtyMemoIds = new Set<number>();

	const autosave = createAutosave(saveDirtyMemos, {
		onStatus: (status) => (saveStatus = status)
	});

	// ---- お絵描きボード ----
	let drawings = $state<Drawing[]>([]);
	let currentDrawingId = $state<number>();
	let canvas = $state<HTMLCanvasElement | null>(null);
	let ctx: CanvasRenderingContext2D | null = null;
	let isDrawing = false;
	// キャンバスの保存と削除を、呼んだ順に 1 つずつ実行するためのキュー
	let drawingQueue: Promise<unknown> = Promise.resolve();

	onMount(async () => {
		try {
			memos = await db.memos.toArray();
			if (memos.length === 0) memos = [await createMemo()];
			currentMemoId = memos[0].id;

			drawings = await db.drawings.toArray();
			if (drawings.length === 0) drawings = [await createDrawing()];
			currentDrawingId = drawings[0].id;
		} catch (error) {
			// 読み込めていない状態で保存すると、保存済みのデータを上書きしてしまうので保存しない
			loadFailed = true;
			console.error('データの読み込みに失敗しました:', error);
		} finally {
			isLoading = false;
		}
	});

	onDestroy(() => {
		void autosave.flush();
	});

	// ---- テキストメモの保存・ページ操作 ----

	async function createMemo(): Promise<Memo> {
		const memo = { title: '', content: '' };
		const id = await db.memos.add(memo);
		return { id, ...memo };
	}

	async function saveDirtyMemos() {
		const targets = memos.filter((m) => dirtyMemoIds.has(m.id)).map((m) => $state.snapshot(m));
		dirtyMemoIds.clear();
		try {
			await db.memos.bulkPut(targets);
		} catch (error) {
			// 失敗したら次の保存でやり直す
			for (const m of targets) dirtyMemoIds.add(m.id);
			throw error;
		}
	}

	function handleInput() {
		if (loadFailed || currentMemoId === undefined) return;
		dirtyMemoIds.add(currentMemoId);
		autosave.schedule();
	}

	async function addMemo() {
		try {
			const memo = await createMemo();
			memos.push(memo);
			currentMemoId = memo.id;
		} catch (error) {
			console.error('ページの作成に失敗しました:', error);
			alert('ページを作成できませんでした');
		}
	}

	async function removeMemo() {
		const index = memoIndex;
		const memo = memos[index];
		if (!memo || memos.length <= 1) return;
		if (!confirm(`『${memoLabel(memo)}』を削除しますか?この操作は元に戻せません`)) return;

		// 削除したページが、あとから保存されて復活しないようにする
		dirtyMemoIds.delete(memo.id);
		await autosave.flush(); // 実行中の保存があれば終わるのを待つ
		try {
			await db.memos.delete(memo.id);
		} catch (error) {
			console.error('ページの削除に失敗しました:', error);
			alert('ページを削除できませんでした');
			return;
		}
		memos.splice(index, 1);
		currentMemoId = (memos[index] ?? memos[index - 1]).id;
	}

	function memoLabel(memo: Memo) {
		return memo.title.trim() || '無題';
	}

	// ---- お絵描きボードの保存・ページ操作 ----

	async function createDrawing(): Promise<Drawing> {
		const drawing = { canvasData: '' };
		const id = await db.drawings.add(drawing);
		return { id, ...drawing };
	}

	function enqueueDrawingTask<T>(task: () => Promise<T>): Promise<T> {
		const result = drawingQueue.then(task);
		drawingQueue = result.catch(() => {});
		return result;
	}

	$effect(() => {
		// タブ・キャンバス・選択中のページが変わったときだけ読み込み直す
		// (絵のデータの変化には反応しない。線を描くたびに描き直さないため)
		if (activeTab !== 'canvas' || !canvas || currentDrawingId === undefined) return;
		const id = currentDrawingId;
		const data = untrack(() => drawings.find((d) => d.id === id)?.canvasData);
		if (data === undefined) return;

		const context = canvas.getContext('2d');
		ctx = context;
		if (!context) return;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.strokeStyle = '#000000';
		context.lineWidth = 3;
		context.lineCap = 'round';
		context.lineJoin = 'round';

		if (!data) return;
		let cancelled = false;
		const img = new Image();
		img.onload = () => {
			// 読み込み中に別のページへ切り替えていたら描かない
			if (!cancelled) context.drawImage(img, 0, 0);
		};
		img.src = data;
		return () => {
			cancelled = true;
		};
	});

	function startDrawing(e: MouseEvent | TouchEvent) {
		if (loadFailed) return;
		isDrawing = true;
		draw(e);
	}

	function stopDrawing() {
		if (isDrawing) {
			isDrawing = false;
			ctx?.beginPath();
			void saveCanvasData();
		}
	}

	function draw(e: MouseEvent | TouchEvent) {
		if (!isDrawing || !canvas || !ctx) return;

		let clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
		let clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
		const rect = canvas.getBoundingClientRect();
		const x = clientX - rect.left;
		const y = clientY - rect.top;

		ctx.lineTo(x, y);
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(x, y);
	}

	function setDrawingData(id: number, canvasData: string) {
		// 画面上のデータを先に更新し、DB への書き込みはキューで順番に行う
		const drawing = drawings.find((d) => d.id === id);
		if (drawing) drawing.canvasData = canvasData;
		return enqueueDrawingTask(() => db.drawings.put({ id, canvasData })).catch((error) => {
			console.error('キャンバスデータの保存に失敗しました:', error);
		});
	}

	async function saveCanvasData() {
		if (!canvas || currentDrawingId === undefined) return;
		await setDrawingData(currentDrawingId, canvas.toDataURL());
	}

	async function clearCanvas() {
		if (!canvas || !ctx || currentDrawingId === undefined || loadFailed) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		await setDrawingData(currentDrawingId, '');
	}

	async function addDrawing() {
		try {
			const drawing = await enqueueDrawingTask(createDrawing);
			drawings.push(drawing);
			currentDrawingId = drawing.id;
		} catch (error) {
			console.error('ページの作成に失敗しました:', error);
			alert('ページを作成できませんでした');
		}
	}

	async function removeDrawing() {
		const index = drawings.findIndex((d) => d.id === currentDrawingId);
		const drawing = drawings[index];
		if (!drawing || drawings.length <= 1) return;
		if (!confirm(`『${drawingLabel(index)}』を削除しますか?この操作は元に戻せません`)) return;

		try {
			// 先に呼ばれた保存が終わってから削除する(削除後に保存されて復活しないように)
			await enqueueDrawingTask(() => db.drawings.delete(drawing.id));
		} catch (error) {
			console.error('ページの削除に失敗しました:', error);
			alert('ページを削除できませんでした');
			return;
		}
		drawings.splice(index, 1);
		currentDrawingId = (drawings[index] ?? drawings[index - 1]).id;
	}

	function drawingLabel(index: number) {
		return `ボード ${index + 1}`;
	}

	// ---- 共通 ----

	// タブが裏に回ったときやページを離れるときは、待たずに保存する(スマホでタブが破棄される前に保存するため)
	function handleVisibilityChange() {
		if (document.visibilityState === 'hidden') void autosave.flush();
	}

	function handlePageHide() {
		void autosave.flush();
	}

	function handleKeydown(event: KeyboardEvent) {
		//MacのCommandキー(metaKey)またはWindows/LinuxのCtrlキー(ctrlKey)が押されていて、かつ「S」キーの場合
		if ((event.ctrlKey || event.metaKey) && event.key === 's') {
			event.preventDefault(); //ブラウザ標準の「名前を付けて保存」を禁止
			void autosave.flush();
		}
	}

	const saveStatusLabel: Record<SaveStatus, string> = {
		idle: '',
		pending: '保存中…',
		saving: '保存中…',
		saved: '保存済み',
		error: '保存に失敗しました'
	};
</script>

<svelte:window onkeydown={handleKeydown} onpagehide={handlePageHide} />
<svelte:document onvisibilitychange={handleVisibilityChange} />

<h1>One Board</h1>
{#if isLoading}
	<p>Loading...</p>
{:else}
	<nav class="tab-bar">
		<button
			onclick={() => (activeTab = 'text')}
			class="tab-btn"
			class:active={activeTab === 'text'}
		>
			テキストメモ
		</button>
		<button
			onclick={() => (activeTab = 'canvas')}
			class="tab-btn"
			class:active={activeTab === 'canvas'}
		>
			お絵描きボード
		</button>
	</nav>

	{#if activeTab === 'text'}
		<PageTabs
			pages={memos.map((m) => ({ id: m.id, label: memoLabel(m) }))}
			currentId={currentMemoId}
			disabled={loadFailed}
			onselect={(id) => (currentMemoId = id)}
			onadd={addMemo}
			onremove={removeMemo}
		/>
		<main class="word-container">
			<p class="save-status" class:error={loadFailed || saveStatus === 'error'} aria-live="polite">
				{loadFailed ? '読み込みに失敗したため、保存していません' : saveStatusLabel[saveStatus]}
			</p>
			{#if memoIndex !== -1}
				<input
					type="text"
					bind:value={memos[memoIndex].title}
					oninput={handleInput}
					placeholder="無題のドキュメント"
					class="word-title"
				/>
				<hr class="word-divider" />
				<textarea
					bind:value={memos[memoIndex].content}
					oninput={handleInput}
					placeholder="ここにメモを入力..."
					class="word-body"></textarea>
			{/if}
		</main>
	{:else}
		<PageTabs
			pages={drawings.map((d, i) => ({ id: d.id, label: drawingLabel(i) }))}
			currentId={currentDrawingId}
			disabled={loadFailed}
			onselect={(id) => (currentDrawingId = id)}
			onadd={addDrawing}
			onremove={removeDrawing}
		/>
		<main class="canvas-container">
			<div class="toolbar">
				<button onclick={clearCanvas} class="clear-btn">クリア</button>
			</div>
			<canvas
				bind:this={canvas}
				width="800"
				height="600"
				onmousedown={startDrawing}
				onmouseup={stopDrawing}
				onmouseleave={stopDrawing}
				onmousemove={draw}
				ontouchstart={startDrawing}
				ontouchend={stopDrawing}
				ontouchmove={draw}
				class="drawing-canvas"
			></canvas>
		</main>
	{/if}
{/if}

<style>
	:global(body) {
		background-color: #f3f3f3;
		margin: 0;
		font-family: sans-serif;
	}
	.word-container {
		background-color: #ffffff;
		max-width: 800px;
		min-height: 100vh;
		margin: 0 auto;
		padding: 40px 60px;
		box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
		display: flex;
		flex-direction: column;
	}
	.save-status {
		margin: 0 0 8px;
		min-height: 1.2em;
		font-size: 12px;
		color: #888;
		text-align: right;
	}
	.save-status.error {
		color: #d33;
	}
	.word-title {
		font-size: 24px;
		font-weight: bold;
		border: none;
		outline: none;
		width: 100%;
		margin-bottom: 10px;
	}
	.word-divider {
		border: 0;
		border-top: 1px solid #e0e0e0;
		margin-bottom: 20px;
	}
	.word-body {
		flex: 1;
		font-size: 16px;
		line-height: 1.6;
		border: none;
		outline: none;
		resize: none;
		width: 100%;
	}
	h1 {
		text-align: center;
		margin-top: 20px;
	}
	.canvas-container {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 20px;
	}
	.toolbar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 800px;
		margin-bottom: 10px;
	}
	.clear-btn {
		background-color: #ff4d4d;
		color: white;
		border: none;
		padding: 8px 16px;
		border-radius: 4px;
		cursor: pointer;
		font-weight: bold;
	}
	.drawing-canvas {
		background-color: #ffffff;
		border: 1px solid #ccc;
		box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
		border-radius: 4px;
		cursor: crosshair;
		touch-action: none;
	}
	nav.tab-bar {
		display: flex;
		justify-content: center;
		margin-bottom: 20px;
	}
	button.tab-btn {
		background-color: #ffffff;
		color: #4d4dff;
		border: 1px solid #4d4dff;
		padding: 8px 16px;
		border-radius: 4px;
		cursor: pointer;
		font-weight: bold;
		margin-right: 20px;
	}
	button.tab-btn.active {
		background-color: #4d4dff;
		color: white;
	}
</style>
