import type { ApiTransport } from '../types';
import { MockServer, type Role, type StateStore } from './server';
import { SCHEMA_VERSION, type DbState } from './state';
import { DEMO_STORAGE_KEY } from '../demo';

export const STORAGE_KEY = DEMO_STORAGE_KEY;
const DB_NAME = 'ela-demo-files';

/** localStorage persistence for the demo (TECH_SPEC: localStorage only in demo mode). */
export const localStateStore: StateStore = {
  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DbState;
      return parsed.schema === SCHEMA_VERSION ? parsed : null;
    } catch {
      return null;
    }
  },
  save(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Demo state could not be saved', e);
    }
  },
  clear() {
    localStorage.removeItem(STORAGE_KEY);
  },
};

// --- Uploaded files: IndexedDB stands in for the signed-URL object storage ------------------

interface StoredFile {
  blob: Blob;
  name: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const req = fn(tx.objectStore('files'));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export const mockFiles = {
  async put(id: string, file: StoredFile): Promise<void> {
    await idb('readwrite', (s) => s.put(file, id));
  },
  async get(id: string): Promise<StoredFile | undefined> {
    return idb<StoredFile | undefined>('readonly', (s) => s.get(id));
  },
  async size(id: string): Promise<number | null> {
    const f = await mockFiles.get(id);
    return f ? f.blob.size : null;
  },
  async clear(): Promise<void> {
    await idb('readwrite', (s) => s.clear());
  },
};

let server: MockServer | null = null;

export function getMockServer(): MockServer {
  server ??= new MockServer({ store: localStateStore, blobs: mockFiles, botUsername: process.env.NEXT_PUBLIC_BOT_USERNAME || 'MyLumyBot' });
  return server;
}

/** Simulated network latency so loading states are visible and exercised. */
const delay = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 180));

export function createMockTransport(role: Role = 'student'): ApiTransport {
  return {
    async call(op, args) {
      await delay();
      return getMockServer().call(op, args, role);
    },
  };
}
