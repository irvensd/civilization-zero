/** Named worlds kept on this device. A save is a portable checkpoint string plus its metadata. */
export interface SavedWorld { name: string; saved: number; tick: number; seed: number; size: number; people: number; text: string }

const DB = 'civilization-zero';
const STORE = 'worlds';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'name' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('This browser will not store worlds. You can still export a file.'));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode), request = act(transaction.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('The browser refused to store this world.'));
      transaction.onabort = () => reject(new Error('The browser ran out of room to store this world.'));
    });
  } finally { db.close(); }
}

export const browserStorage = {
  available: () => typeof indexedDB !== 'undefined',
  list: async (): Promise<Omit<SavedWorld, 'text'>[]> => {
    const all = await run<SavedWorld[]>('readonly', store => store.getAll());
    return all.map(({ text: _text, ...meta }) => meta).sort((a, b) => b.saved - a.saved);
  },
  get: async (name: string): Promise<SavedWorld | undefined> => run('readonly', store => store.get(name)),
  put: async (world: SavedWorld): Promise<void> => { await run('readwrite', store => store.put(world)); },
  remove: async (name: string): Promise<void> => { await run('readwrite', store => store.delete(name)); },
};
