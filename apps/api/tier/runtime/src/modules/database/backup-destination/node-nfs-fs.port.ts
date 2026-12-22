import { constants } from 'node:fs'
import { access, stat, writeFile } from 'node:fs/promises'

import type {
    NfsFsPort,
    NfsFsProbeResult,
} from './backup-destination-adapter.types'

/** The live filesystem probe for an NFS mount point. No NFS library is needed. */
export class NodeNfsFsPort implements NfsFsPort {
    async probe(path: string): Promise<NfsFsProbeResult> {
        try {
            const info = await stat(path)
            if (!info.isDirectory()) return { kind: 'not-directory' }
            await access(path, constants.R_OK | constants.W_OK)
            return { kind: 'ok' }
        } catch (cause) {
            const code = errorCode(cause)
            if (code === 'ENOENT') return { kind: 'missing' }
            if (code === 'EACCES' || code === 'EPERM') return { kind: 'denied' }
            return { kind: 'failed', reason: sanitizeFsError(cause, path) }
        }
    }

    async writeFile(path: string, data: Uint8Array): Promise<void> {
        await writeFile(path, data)
    }
}

function errorCode(cause: unknown): string | null {
    if (typeof cause !== 'object' || cause === null) return null
    const code = (cause as { readonly code?: unknown }).code
    return typeof code === 'string' ? code : null
}

function sanitizeFsError(cause: unknown, path: string): string {
    const raw = cause instanceof Error ? cause.message : String(cause)
    const safe = raw.split(path).join('<mount>').replace(/\s+/g, ' ').trim()
    if (safe === '') return 'the filesystem probe failed'
    return safe.length > 400 ? `…${safe.slice(-400)}` : safe
}
