import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave, type SaveStatus } from './autosave';

describe('createAutosave', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('入力が止まってから一度だけ保存する', async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const autosave = createAutosave(save, { delay: 1000 });

		autosave.schedule();
		await vi.advanceTimersByTimeAsync(500);
		autosave.schedule();
		await vi.advanceTimersByTimeAsync(999);
		expect(save).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(save).toHaveBeenCalledTimes(1);
		expect(autosave.dirty).toBe(false);
	});

	it('flush は待たずに保存し、予約済みの保存は取り消す', async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const autosave = createAutosave(save, { delay: 1000 });

		autosave.schedule();
		await autosave.flush();
		expect(save).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(2000);
		expect(save).toHaveBeenCalledTimes(1);
	});

	it('変更がなければ保存しない', async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const autosave = createAutosave(save);

		await autosave.flush();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(save).not.toHaveBeenCalled();
	});

	it('状態を pending → saving → saved の順に知らせる', async () => {
		const statuses: SaveStatus[] = [];
		const autosave = createAutosave(() => Promise.resolve(), {
			onStatus: (s) => statuses.push(s)
		});

		autosave.schedule();
		await autosave.flush();
		expect(statuses).toEqual(['pending', 'saving', 'saved']);
	});

	it('保存に失敗したら error を知らせ、次の flush でやり直す', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const save = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
		const statuses: SaveStatus[] = [];
		const autosave = createAutosave(save, { onStatus: (s) => statuses.push(s) });

		autosave.schedule();
		await autosave.flush();
		expect(statuses.at(-1)).toBe('error');
		expect(autosave.dirty).toBe(true);

		await autosave.flush();
		expect(save).toHaveBeenCalledTimes(2);
		expect(statuses.at(-1)).toBe('saved');
	});

	it('保存中に入った変更も、あとで保存する', async () => {
		let resolveFirst!: () => void;
		const save = vi
			.fn()
			.mockImplementationOnce(() => new Promise<void>((r) => (resolveFirst = r)))
			.mockResolvedValue(undefined);
		const statuses: SaveStatus[] = [];
		const autosave = createAutosave(save, { onStatus: (s) => statuses.push(s) });

		autosave.schedule();
		const first = autosave.flush();
		autosave.schedule(); // 保存中の変更
		resolveFirst();
		await first;
		expect(statuses.at(-1)).toBe('pending'); // まだ保存済みではない

		await autosave.flush();
		expect(save).toHaveBeenCalledTimes(2);
		expect(statuses.at(-1)).toBe('saved');
	});

	it('保存を同時に走らせない', async () => {
		let active = 0;
		let maxActive = 0;
		const save = vi.fn(async () => {
			active++;
			maxActive = Math.max(maxActive, active);
			await Promise.resolve();
			active--;
		});
		const autosave = createAutosave(save);

		autosave.schedule();
		const a = autosave.flush();
		autosave.schedule();
		const b = autosave.flush();
		await Promise.all([a, b]);

		expect(save).toHaveBeenCalledTimes(2);
		expect(maxActive).toBe(1);
	});
});
