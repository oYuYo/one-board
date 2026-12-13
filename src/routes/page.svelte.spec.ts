import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { db } from '#lib/db.js';
import Page from './+page.svelte';

const addButton = () => page.getByRole('button', { name: 'ページを追加' });
const removeButton = () => page.getByRole('button', { name: 'ページを削除' });
const pageTab = (name: string) => page.getByRole('tab', { name, exact: true });
const titleInput = () => page.getByPlaceholder('無題のドキュメント');
const bodyInput = () => page.getByPlaceholder('ここにメモを入力...');

async function memosInDb() {
	return (await db.memos.toArray()).map(({ title, content }) => ({ title, content }));
}

describe('複数ページ', () => {
	beforeEach(async () => {
		await db.memos.clear();
		await db.drawings.clear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('最初は 1 ページで、「-」は押せない', async () => {
		render(Page);

		await expect.element(pageTab('無題')).toBeInTheDocument();
		await expect.element(removeButton()).toBeDisabled();
		expect(await db.memos.count()).toBe(1);
	});

	it('既存のメモを 1 ページ目として表示する', async () => {
		await db.memos.put({ id: 1, title: '既存のメモ', content: '本文' });
		render(Page);

		await expect.element(pageTab('既存のメモ')).toHaveAttribute('aria-selected', 'true');
		await expect.element(bodyInput()).toHaveValue('本文');
	});

	it('「+」でページを追加して開き、タブで切り替えられる', async () => {
		render(Page);
		await userEvent.fill(titleInput(), '1枚目');
		await userEvent.fill(bodyInput(), 'いちまいめ');

		await addButton().click();
		await expect.element(pageTab('無題')).toHaveAttribute('aria-selected', 'true');
		await expect.element(titleInput()).toHaveValue('');
		await expect.element(removeButton()).toBeEnabled();

		await pageTab('1枚目').click();
		await expect.element(bodyInput()).toHaveValue('いちまいめ');
	});

	it('入力の直後にページを切り替えても、別のページに書き込まない', async () => {
		render(Page);
		await addButton().click();
		await pageTab('無題').first().click();

		await userEvent.fill(titleInput(), 'A');
		await pageTab('無題').click(); // 保存される前に 2 ページ目へ
		await userEvent.fill(titleInput(), 'B');

		// 自動保存は入力が止まってから 1 秒後なので、余裕をもって待つ
		await expect.poll(memosInDb, { timeout: 3000 }).toEqual([
			{ title: 'A', content: '' },
			{ title: 'B', content: '' }
		]);
	});

	it('「-」は確認してから、ページと保存データを削除する', async () => {
		render(Page);
		await userEvent.fill(titleInput(), '残す');
		await addButton().click();
		await userEvent.fill(titleInput(), '消す');
		await expect.poll(() => db.memos.count()).toBe(2);

		const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
		await removeButton().click();
		expect(confirm).toHaveBeenCalledWith('『消す』を削除しますか?この操作は元に戻せません');
		await expect.element(pageTab('消す')).toBeInTheDocument();

		confirm.mockReturnValueOnce(true);
		await removeButton().click();
		await expect.element(pageTab('消す')).not.toBeInTheDocument();
		await expect.element(pageTab('残す')).toHaveAttribute('aria-selected', 'true');
		await expect.poll(memosInDb).toEqual([{ title: '残す', content: '' }]);
		await expect.element(removeButton()).toBeDisabled();
	});

	it('入力の直後に削除しても、削除したページが復活しない', async () => {
		render(Page);
		await addButton().click();
		await userEvent.fill(titleInput(), 'すぐ消す');

		vi.spyOn(window, 'confirm').mockReturnValue(true);
		await removeButton().click(); // 自動保存の前に削除
		await expect.element(pageTab('すぐ消す')).not.toBeInTheDocument();

		await new Promise((resolve) => setTimeout(resolve, 1500)); // 自動保存の待ち時間を過ぎても
		expect(await memosInDb()).toEqual([{ title: '', content: '' }]);
	});

	it('お絵描きボードも、ページの追加と削除ができる', async () => {
		render(Page);
		await page.getByRole('button', { name: 'お絵描きボード' }).click();
		await expect.element(pageTab('ボード 1')).toHaveAttribute('aria-selected', 'true');
		await expect.element(removeButton()).toBeDisabled();

		await addButton().click();
		await expect.element(pageTab('ボード 2')).toHaveAttribute('aria-selected', 'true');
		expect(await db.drawings.count()).toBe(2);

		vi.spyOn(window, 'confirm').mockReturnValue(true);
		await removeButton().click();
		await expect.element(pageTab('ボード 2')).not.toBeInTheDocument();
		await expect.poll(() => db.drawings.count()).toBe(1);
		// テキストメモのページには影響しない
		expect(await db.memos.count()).toBe(1);
	});
});
