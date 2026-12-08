import type { DatabaseImportStatus } from '@deployer/bff-contracts'
import { DATABASE_IMPORT_MAX_BYTES } from '@deployer/bff-contracts/modules/databases'
import type {
    ManagedDatabaseEngine,
    ManagedDatabaseStatus,
} from '@deployer/contracts-entities'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The dump-import form's rules, separated from the sheet so they can be
 * tested without a browser. The runtime re-checks every one of them; this file
 * only keeps a person from uploading a file that would be refused, and explains
 * why a database cannot take an import at all.
 */

const SQL_EXTENSIONS = ['.sql', '.txt', '.pgsql'] as const
const MONGO_EXTENSIONS = ['.archive', '.gz', '.mongodump'] as const

export function databaseImportAccept(engine: ManagedDatabaseEngine): string {
    switch (engine) {
        case 'postgres':
            return '.sql,.txt,.pgsql,text/plain,application/sql'
        case 'mysql':
        case 'mariadb':
            return '.sql,.txt,text/plain,application/sql'
        case 'mongodb':
            return '.archive,.gz,.mongodump,application/gzip,application/octet-stream'
        case 'redis':
            return ''
    }
}

/** Why the sheet's file input and submit button must stay closed, or null. */
export function databaseImportUnavailableReason(input: {
    readonly engine: ManagedDatabaseEngine
    readonly status: ManagedDatabaseStatus
}): string | null {
    if (input.engine === 'redis') {
        return 'Redis stores an RDB snapshot, not a SQL dump. Restore it from a platform backup instead; the runtime refuses a dump import for this engine.'
    }
    if (input.status !== 'running') {
        return `The database is ${input.status}. Start it before importing; the import runs against its live database.`
    }
    return null
}

export type DatabaseImportFileCheck =
    { readonly ok: true } | { readonly ok: false; readonly problem: string }

export function formatImportSize(bytes: number): string {
    if (bytes < 1024) return `${String(bytes)} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function hasExtension(name: string, extensions: readonly string[]): boolean {
    const lower = name.toLowerCase()
    return extensions.some((extension) => lower.endsWith(extension))
}

export function validateDatabaseImportFile(
    file: { readonly name: string; readonly size: number },
    engine: ManagedDatabaseEngine
): DatabaseImportFileCheck {
    if (engine === 'redis') {
        return {
            ok: false,
            problem: 'Redis does not accept a dump import.',
        }
    }
    const name = file.name.trim()
    if (
        name.length === 0 ||
        name.length > 255 ||
        name.includes('\0') ||
        name.includes('/') ||
        name.includes('\\')
    ) {
        return {
            ok: false,
            problem: 'Choose a file with a plain name, not a path.',
        }
    }
    if (file.size === 0) {
        return { ok: false, problem: 'The selected file is empty.' }
    }
    if (file.size > DATABASE_IMPORT_MAX_BYTES) {
        return {
            ok: false,
            problem: `The file is ${formatImportSize(file.size)}; the limit is ${formatImportSize(DATABASE_IMPORT_MAX_BYTES)}.`,
        }
    }
    const allowed = engine === 'mongodb' ? MONGO_EXTENSIONS : SQL_EXTENSIONS
    if (!hasExtension(name, allowed)) {
        return {
            ok: false,
            problem:
                engine === 'mongodb'
                    ? 'Choose a mongodump archive (.archive or .gz), not a text SQL file.'
                    : `Choose a text SQL dump (${SQL_EXTENSIONS.join(', ')}), not an archive.`,
        }
    }
    return { ok: true }
}

/**
 * Chunked `btoa`: `String.fromCharCode(...bytes)` on a large dump array exceeds
 * the engine's argument limit. Each chunk is small enough for one call.
 */
export function base64FromBytes(bytes: Uint8Array): string {
    let binary = ''
    const chunk = 0x8000
    for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
    }
    return btoa(binary)
}

export function importStatus(status: DatabaseImportStatus): {
    tone: Tone
    word: string
} {
    switch (status) {
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'succeeded':
            return { tone: 'live', word: 'Succeeded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function importModeLabel(mode: 'append' | 'replace'): string {
    return mode === 'replace' ? 'Replace existing data' : 'Add to existing data'
}
