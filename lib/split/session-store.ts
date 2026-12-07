// The returning-visitor session. When the tool finishes a split it writes the
// last session (source file + stem WAV/MP3 blobs) into IndexedDB on the
// visitor's own device, and the home page offers to reopen it. Everything
// stays on the device: nothing is uploaded, nothing leaves the browser.

export const SESSION_META_KEY = "im_last_split";
export const SESSION_DISMISS_KEY = "im_welcome_dismissed";

const DB_NAME = "im-split-session";
const DB_VERSION = 1;
const STORE = "last";
// A source file bigger than this is not kept: IndexedDB quota on mobile is
// tight and a 200 MB original would evict the record for everyone.
const MAX_SOURCE_BYTES = 120_000_000;

export type SessionMeta = {
  fileName: string;
  mode: "2" | "4";
  savedAt: number;
  durationSec: number;
};

export type SavedSession = SessionMeta & {
  source: Blob;
  lanes: { key: string; wav: Blob; mp3: Blob | null }[];
  instrumental: { wav: Blob; mp3: Blob | null } | null;
};

export function maxSourceBytes(): number {
  return MAX_SOURCE_BYTES;
}

export function readSessionMeta(): SessionMeta | null {
  try {
    const raw = window.localStorage.getItem(SESSION_META_KEY);
    if (!raw) return null;
    const meta = JSON.parse(raw) as SessionMeta;
    if (!meta || typeof meta.fileName !== "string" || typeof meta.savedAt !== "number") return null;
    return meta;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("idb-open"));
  });
}

export async function saveSession(session: SavedSession): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(session, "last");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("idb-put"));
    tx.onabort = () => reject(tx.error ?? new Error("idb-abort"));
  });
  db.close();
  try {
    window.localStorage.setItem(
      SESSION_META_KEY,
      JSON.stringify({
        fileName: session.fileName,
        mode: session.mode,
        savedAt: session.savedAt,
        durationSec: session.durationSec,
      } satisfies SessionMeta),
    );
  } catch {
    /* meta is an optimisation: the card only renders when it is readable */
  }
}

export async function loadSession(): Promise<SavedSession | null> {
  try {
    const db = await openDb();
    const session = await new Promise<SavedSession | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get("last");
      req.onsuccess = () => resolve((req.result as SavedSession | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("idb-get"));
    });
    db.close();
    return session;
  } catch {
    return null;
  }
}

export function forgetSession(): void {
  try {
    window.localStorage.removeItem(SESSION_META_KEY);
  } catch {
    /* nothing */
  }
}

export function welcomeDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(SESSION_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissWelcome(): void {
  try {
    window.sessionStorage.setItem(SESSION_DISMISS_KEY, "1");
  } catch {
    /* nothing */
  }
}
