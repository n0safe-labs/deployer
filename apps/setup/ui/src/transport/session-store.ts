/**
 * The minimum tab-scoped record needed to reopen a paired setup session after
 * a hard reload, when the pairing fragment has already been stripped from the
 * URL.
 *
 * Records are keyed by `sessionId`, so two tabs pairing two different relay
 * sessions no longer overwrite each other. `sessionStorage` holds a per-tab
 * pointer to the active session id; `IndexedDB` is shared by the profile.
 *
 * The claim token, plaintext configuration and setup secrets are deliberately
 * absent. The AES-GCM key is derived non-extractable and IndexedDB
 * structured-clones it as-is, so the key cannot be exported from storage.
 */
export interface PersistedSetupSession {
    /** The relay origin this record belongs to (not the IndexedDB key). */
    readonly relayOrigin: string
    readonly sessionId: string
    readonly key: CryptoKey
    readonly browserNonce: string
    /** Highest authenticated outer envelope sequence. */
    readonly lastOuterSequence: number
    /** Absolute session expiry from `session.describe`. */
    readonly expiresAt: number
    /** Last write time, used to pick the most recent fallback record. */
    readonly savedAt: number
}

interface SessionPointer {
    readonly relayOrigin: string
    readonly sessionId: string
}

const DB_NAME = 'deployer-setup-session'
const STORE_NAME = 'sessions'
const STORE_KEY = 'sessionId'
const POINTER_KEY = 'deployer.setup.activeSession'
const DB_VERSION = 2

let database: Promise<IDBDatabase | null> | null = null

/** The relay cookie/session is scoped by origin, not by a URL path. */
export function relayOriginOf(baseUrl: string): string {
    try {
        return new URL(baseUrl).origin
    } catch {
        return baseUrl
    }
}

function getIndexedDb(): IDBFactory | null {
    try {
        return typeof indexedDB === 'undefined' ? null : indexedDB
    } catch {
        return null
    }
}

function getSessionStorage(): Storage | null {
    try {
        return typeof sessionStorage === 'undefined' ? null : sessionStorage
    } catch {
        return null
    }
}

function readPointer(): SessionPointer | null {
    const storage = getSessionStorage()
    if (storage === null) return null
    try {
        const raw = storage.getItem(POINTER_KEY)
        if (raw === null) return null
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null) return null
        const value = parsed as Partial<SessionPointer>
        if (
            typeof value.relayOrigin !== 'string' ||
            value.relayOrigin.length === 0 ||
            typeof value.sessionId !== 'string' ||
            value.sessionId.length === 0
        ) {
            return null
        }
        return {
            relayOrigin: value.relayOrigin,
            sessionId: value.sessionId,
        }
    } catch {
        return null
    }
}

function writePointer(pointer: SessionPointer): void {
    const storage = getSessionStorage()
    if (storage === null) return
    try {
        storage.setItem(POINTER_KEY, JSON.stringify(pointer))
    } catch {
        // A full/disabled sessionStorage only loses the fallback preference;
        // IndexedDB still holds the record.
    }
}

function clearPointerIfMatches(relayOrigin: string, sessionId: string): void {
    const pointer = readPointer()
    if (
        pointer?.relayOrigin !== relayOrigin ||
        pointer.sessionId !== sessionId
    ) {
        return
    }
    const storage = getSessionStorage()
    if (storage === null) return
    try {
        storage.removeItem(POINTER_KEY)
    } catch {
        // Best effort; a stale pointer is ignored by the expiry check.
    }
}

function openDatabase(): Promise<IDBDatabase | null> {
    if (database !== null) return database

    const factory = getIndexedDb()
    if (factory === null) {
        database = Promise.resolve(null)
        return database
    }

    database = new Promise<IDBDatabase | null>((resolve) => {
        let settled = false
        const finish = (value: IDBDatabase | null): void => {
            if (settled) return
            settled = true
            resolve(value)
        }

        let request: IDBOpenDBRequest
        try {
            request = factory.open(DB_NAME, DB_VERSION)
        } catch {
            finish(null)
            return
        }

        request.onupgradeneeded = () => {
            const db = request.result
            const transaction = request.transaction
            const previous =
                transaction !== null && db.objectStoreNames.contains(STORE_NAME)
                    ? transaction.objectStore(STORE_NAME)
                    : null

            if (previous === null) {
                db.createObjectStore(STORE_NAME, { keyPath: STORE_KEY })
                return
            }

            // Version 1 was keyed by relay origin. Preserve its records under
            // the new sessionId key; the relay's describe call still validates
            // the session before it is resumed.
            const rows = previous.getAll()
            rows.onsuccess = () => {
                db.deleteObjectStore(STORE_NAME)
                const store = db.createObjectStore(STORE_NAME, {
                    keyPath: STORE_KEY,
                })
                for (const row of rows.result as unknown[]) {
                    if (typeof row !== 'object' || row === null) continue
                    const legacy = row as Partial<PersistedSetupSession>
                    if (
                        typeof legacy.relayOrigin !== 'string' ||
                        typeof legacy.sessionId !== 'string' ||
                        legacy.sessionId.length === 0 ||
                        typeof legacy.browserNonce !== 'string' ||
                        legacy.browserNonce.length === 0 ||
                        typeof legacy.lastOuterSequence !== 'number' ||
                        !Number.isInteger(legacy.lastOuterSequence) ||
                        legacy.lastOuterSequence < 0
                    ) {
                        continue
                    }
                    store.put({
                        ...legacy,
                        expiresAt:
                            typeof legacy.expiresAt === 'number'
                                ? legacy.expiresAt
                                : Number.MAX_SAFE_INTEGER,
                        savedAt:
                            typeof legacy.savedAt === 'number'
                                ? legacy.savedAt
                                : Date.now(),
                    })
                }
            }
        }
        request.onsuccess = () => {
            finish(request.result)
        }
        request.onerror = () => {
            finish(null)
        }
        request.onblocked = () => {
            finish(null)
        }
    })

    return database
}

function readRecord<T>(key: string): Promise<T | null> {
    return openDatabase().then((db) => {
        if (db === null) return null
        return new Promise<T | null>((resolve) => {
            try {
                const transaction = db.transaction(STORE_NAME, 'readonly')
                const request = transaction
                    .objectStore(STORE_NAME)
                    .get(key) as IDBRequest<T | undefined>
                request.onsuccess = () => {
                    resolve(request.result ?? null)
                }
                request.onerror = () => {
                    resolve(null)
                }
                transaction.onerror = () => {
                    resolve(null)
                }
                transaction.onabort = () => {
                    resolve(null)
                }
            } catch {
                resolve(null)
            }
        })
    })
}

function readAllRecords<T>(): Promise<readonly T[]> {
    return openDatabase().then((db) => {
        if (db === null) return []
        return new Promise<readonly T[]>((resolve) => {
            try {
                const transaction = db.transaction(STORE_NAME, 'readonly')
                const request = transaction
                    .objectStore(STORE_NAME)
                    .getAll() as IDBRequest<T[]>
                request.onsuccess = () => {
                    resolve(request.result)
                }
                request.onerror = () => {
                    resolve([])
                }
                transaction.onerror = () => {
                    resolve([])
                }
                transaction.onabort = () => {
                    resolve([])
                }
            } catch {
                resolve([])
            }
        })
    })
}

function writeRecord(record: PersistedSetupSession): Promise<void> {
    return openDatabase().then((db) => {
        if (db === null) return
        return new Promise<void>((resolve) => {
            try {
                const transaction = db.transaction(STORE_NAME, 'readwrite')
                transaction.objectStore(STORE_NAME).put(record)
                transaction.oncomplete = () => {
                    resolve()
                }
                transaction.onerror = () => {
                    resolve()
                }
                transaction.onabort = () => {
                    resolve()
                }
            } catch {
                resolve()
            }
        })
    })
}

function deleteRecord(key: string): Promise<void> {
    return openDatabase().then((db) => {
        if (db === null) return
        return new Promise<void>((resolve) => {
            try {
                const transaction = db.transaction(STORE_NAME, 'readwrite')
                transaction.objectStore(STORE_NAME).delete(key)
                transaction.oncomplete = () => {
                    resolve()
                }
                transaction.onerror = () => {
                    resolve()
                }
                transaction.onabort = () => {
                    resolve()
                }
            } catch {
                resolve()
            }
        })
    })
}

function isCryptoKey(value: unknown): value is CryptoKey {
    return typeof CryptoKey !== 'undefined' && value instanceof CryptoKey
}

function isPersistedSession(value: unknown): value is PersistedSetupSession {
    if (typeof value !== 'object' || value === null) return false
    const record = value as Partial<PersistedSetupSession>
    return (
        typeof record.relayOrigin === 'string' &&
        typeof record.sessionId === 'string' &&
        record.sessionId.length > 0 &&
        isCryptoKey(record.key) &&
        typeof record.browserNonce === 'string' &&
        record.browserNonce.length > 0 &&
        typeof record.lastOuterSequence === 'number' &&
        Number.isInteger(record.lastOuterSequence) &&
        record.lastOuterSequence >= 0 &&
        typeof record.expiresAt === 'number' &&
        Number.isFinite(record.expiresAt) &&
        typeof record.savedAt === 'number' &&
        Number.isFinite(record.savedAt)
    )
}

function usableRecord(
    value: unknown,
    relayOrigin: string,
    now: number
): boolean {
    return (
        isPersistedSession(value) &&
        value.relayOrigin === relayOrigin &&
        value.expiresAt > now
    )
}

async function readSessionById(
    relayOrigin: string,
    sessionId: string,
    now: number
): Promise<PersistedSetupSession | null> {
    const record = await readRecord<PersistedSetupSession>(sessionId)
    if (record === null) return null
    if (usableRecord(record, relayOrigin, now)) return record
    if (!isPersistedSession(record)) {
        await deleteRecord(sessionId)
        return null
    }

    // Leave a still-live record for another relay origin untouched; drop this
    // origin's expired record so the fallback scan does not keep considering it.
    if (record.relayOrigin !== relayOrigin || record.expiresAt <= now) {
        await deleteRecord(sessionId)
    }
    return null
}

/**
 * Resolve the record this tab should resume.
 *
 * With an explicit `sessionId`, that record only. Otherwise the sessionStorage
 * pointer first, then the most recently written unexpired record for the same
 * relay origin. A record for another relay origin is never selected.
 */
export async function readPersistedSession(
    relayOrigin: string,
    sessionId?: string
): Promise<PersistedSetupSession | null> {
    const now = Date.now()
    if (sessionId !== undefined) {
        return readSessionById(relayOrigin, sessionId, now)
    }

    const pointer = readPointer()
    if (pointer !== null && pointer.relayOrigin === relayOrigin) {
        const pointed = await readSessionById(
            relayOrigin,
            pointer.sessionId,
            now
        )
        if (pointed !== null) return pointed
        clearPointerIfMatches(relayOrigin, pointer.sessionId)
    }

    const records = await readAllRecords<unknown>()
    const candidates = records
        .filter((record): record is PersistedSetupSession =>
            usableRecord(record, relayOrigin, now)
        )
        .sort((left, right) => right.savedAt - left.savedAt)
    const selected = candidates[0]
    if (selected === undefined) return null
    writePointer({
        relayOrigin: selected.relayOrigin,
        sessionId: selected.sessionId,
    })
    return selected
}

/**
 * Persist one session record and make it this tab's active session.
 * Other sessions' records are never touched.
 */
export async function writePersistedSession(
    record: PersistedSetupSession
): Promise<void> {
    const saved: PersistedSetupSession = { ...record, savedAt: Date.now() }
    await writeRecord(saved)
    writePointer({
        relayOrigin: saved.relayOrigin,
        sessionId: saved.sessionId,
    })
}

/** Clear one session record (and the pointer only when it names that session). */
export async function clearPersistedSession(
    relayOrigin: string,
    sessionId: string
): Promise<void> {
    const record = await readRecord<PersistedSetupSession>(sessionId)
    if (record === null || record.relayOrigin === relayOrigin) {
        await deleteRecord(sessionId)
    }
    clearPointerIfMatches(relayOrigin, sessionId)
}

/** Clear whichever record this tab currently points at, without touching others. */
export async function clearActivePersistedSession(
    relayOrigin: string
): Promise<void> {
    const pointer = readPointer()
    if (pointer !== null && pointer.relayOrigin === relayOrigin) {
        await clearPersistedSession(relayOrigin, pointer.sessionId)
    }
}
