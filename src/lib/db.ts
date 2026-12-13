import Dexie, { type EntityTable } from 'dexie';

export interface Memo {
	id: number;
	title: string;
	content: string;
}

export interface Drawing {
	id: number;
	canvasData: string;
}

export const db = new Dexie('OneboardDB') as Dexie & {
	memos: EntityTable<Memo, 'id'>;
	drawings: EntityTable<Drawing, 'id'>;
};

db.version(2).stores({
	memos: '++id, title, content',
	drawings: '++id, canvasData'
});
