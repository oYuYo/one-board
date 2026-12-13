export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface AutosaveOptions {
	/** 最後の変更から保存するまでの待ち時間(ミリ秒) */
	delay?: number;
	onStatus?: (status: SaveStatus) => void;
}

/**
 * 変更があったときだけ、入力が止まってから `delay` ミリ秒後に `save` を呼ぶ。
 * `flush()` で待たずにすぐ保存する。保存は同時に 1 つしか走らない。
 */
export function createAutosave(
	save: () => Promise<void>,
	{ delay = 1000, onStatus }: AutosaveOptions = {}
) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let dirty = false;
	let running: Promise<void> | null = null;

	function clearTimer() {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
	}

	/** 内容が変わったことを知らせる。保存は少し待ってから行う。 */
	function schedule() {
		dirty = true;
		onStatus?.('pending');
		clearTimer();
		timer = setTimeout(() => void flush(), delay);
	}

	/** 未保存の変更があれば、すぐに保存する。 */
	async function flush(): Promise<void> {
		clearTimer();
		// 保存中なら終わるのを待つ(保存を並行して走らせない)
		while (running) await running;
		if (!dirty) return;

		dirty = false;
		onStatus?.('saving');
		running = save().then(
			() => {
				// 保存中に新しい変更が入っていたら、その分はまだ未保存
				if (!dirty) onStatus?.('saved');
			},
			(error: unknown) => {
				dirty = true;
				onStatus?.('error');
				console.error('データの保存に失敗しました:', error);
			}
		);
		try {
			await running;
		} finally {
			running = null;
		}
	}

	return {
		schedule,
		flush,
		get dirty() {
			return dirty;
		}
	};
}
