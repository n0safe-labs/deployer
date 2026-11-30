/**
 * localStorage that never throws.
 *
 * Reads and writes fail in private windows, with site data blocked, when the quota is full and
 * on the server (no `window`). Every caller gets "nothing stored" or "not saved" instead of an
 * exception, and keeps working from memory for the tab.
 */

export function readStorage(key: string): string | null {
    try {
        if (typeof window === 'undefined') return null
        return window.localStorage.getItem(key)
    } catch {
        return null
    }
}

/** Whether the write reached storage. */
export function writeStorage(key: string, value: string): boolean {
    try {
        if (typeof window === 'undefined') return false
        window.localStorage.setItem(key, value)
        return true
    } catch {
        return false
    }
}

export function removeStorage(key: string): void {
    try {
        if (typeof window === 'undefined') return
        window.localStorage.removeItem(key)
    } catch {
        // Nothing to clean up.
    }
}
