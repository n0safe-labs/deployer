'use client'

import { formatBytes } from '@deployer/ui/dashboard'

import { browserApiOrigin } from '@/lib/api/api-url'

/** Mirrors `UPLOAD_ARCHIVE_MAX_BYTES` in `packages/contracts/bff/modules/uploads.ts`. */
export const UPLOAD_ARCHIVE_MAX_BYTES = 64 * 1024 * 1024

/** Mirrors `UPLOAD_ARCHIVE_EXTENSIONS`; `.tar.gz` ends in `.gz`. */
const ARCHIVE_EXTENSIONS = ['.zip', '.tar', '.tgz', '.gz'] as const

/**
 * The archives chosen in this tab.
 *
 * ── WHY THE FILE IS KEPT HERE ───────────────────────────────────────────────
 * The project API has no field for an upload: `apiSourceOf` turns an archive
 * source into a placeholder image. So the bytes cannot ride to the server in the
 * source, and they cannot be written to localStorage (a 100 MB file is not a
 * preference). They stay in this module's map — one tab, gone on reload — and
 * are additionally POSTed to the BFF preview store when that route is deployed.
 * `source.ref` carries the id either way, so a later consumer has one reference
 * to resolve.
 *
 * ── WHY THE CEILING IS CHECKED BEFORE THE ID EXISTS ─────────────────────────
 * A file over the cap must never enter the map: otherwise the tab, which is
 * already holding decoded images and the topology tree, pays for it twice. The
 * same limit is on the server (`UPLOAD_ARCHIVE_MAX_BYTES`), so the two answers
 * cannot drift.
 */

/** 192 MiB across the tab; the oldest entries are dropped to stay under it. */
const MAX_TAB_BYTES = 192 * 1024 * 1024

const EMPTY: readonly ArchiveMetadata[] = []

export interface ArchiveMetadata {
    archiveId: string
    fileName: string
    fileSize: number
    mimeType: string
    createdAt: string
    /** The BFF route accepted the bytes. */
    remote: boolean
    /** Why the BFF route did not accept them, when it did not. */
    serverProblem: string | null
}

interface TabArchive extends ArchiveMetadata {
    file: File
}

const entries = new Map<string, TabArchive>()
let snapshot: readonly ArchiveMetadata[] = EMPTY
const listeners = new Set<() => void>()

function publish(): void {
    snapshot = [...entries.values()].map(metadataOf)
    for (const listener of listeners) listener()
}

function metadataOf(entry: TabArchive): ArchiveMetadata {
    return {
        archiveId: entry.archiveId,
        fileName: entry.fileName,
        fileSize: entry.fileSize,
        mimeType: entry.mimeType,
        createdAt: entry.createdAt,
        remote: entry.remote,
        serverProblem: entry.serverProblem,
    }
}

export function subscribeArchives(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** Stable between changes, so `useSyncExternalStore` does not loop. */
export function archivesSnapshot(): readonly ArchiveMetadata[] {
    return snapshot
}

export type PutArchiveResult =
    { archive: ArchiveMetadata } | { problem: string }

const ALLOWED_MIME = new Set([
    '',
    'application/zip',
    'application/x-zip-compressed',
    'application/gzip',
    'application/x-gzip',
    'application/x-tar',
    'application/octet-stream',
])

function isAllowedName(fileName: string): boolean {
    const lower = fileName.toLowerCase()
    return ARCHIVE_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/**
 * A v4 UUID. `randomUUID` needs a secure context, and an operator may open the
 * console on a plain-HTTP LAN address; `getRandomValues` works there.
 */
function randomId(): string {
    const cryptoApi = globalThis.crypto
    if (typeof cryptoApi.randomUUID === 'function')
        return cryptoApi.randomUUID()
    const bytes = new Uint8Array(16)
    cryptoApi.getRandomValues(bytes)
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
    const hex = [...bytes]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Validate first, keep second: a rejected file never occupies tab memory. */
export function putArchive(file: File): PutArchiveResult {
    const fileName = file.name.trim()
    if (fileName === '') return { problem: 'The file has no name.' }
    if (!isAllowedName(fileName)) {
        return { problem: 'Choose a .zip, .tar, .tgz or .tar.gz archive.' }
    }
    if (file.size <= 0) return { problem: 'That file is empty.' }
    if (file.size > UPLOAD_ARCHIVE_MAX_BYTES) {
        return {
            problem: `That archive is ${formatBytes(file.size)}; the limit is ${formatBytes(UPLOAD_ARCHIVE_MAX_BYTES)}.`,
        }
    }
    if (file.size > MAX_TAB_BYTES) {
        return {
            problem: `That archive is ${formatBytes(file.size)}; this tab holds at most ${formatBytes(MAX_TAB_BYTES)}.`,
        }
    }
    const declared = file.type.trim().toLowerCase()
    if (!ALLOWED_MIME.has(declared)) {
        return { problem: `${declared} is not an archive type.` }
    }

    while (totalBytes() + file.size > MAX_TAB_BYTES) {
        const oldest = entries.keys().next()
        if (oldest.done === true) break
        entries.delete(oldest.value)
    }

    const entry: TabArchive = {
        archiveId: randomId(),
        fileName,
        fileSize: file.size,
        mimeType: declared === '' ? 'application/octet-stream' : declared,
        createdAt: new Date().toISOString(),
        remote: false,
        serverProblem: null,
        file,
    }
    entries.set(entry.archiveId, entry)
    publish()
    return { archive: metadataOf(entry) }
}

function totalBytes(): number {
    let total = 0
    for (const entry of entries.values()) total += entry.fileSize
    return total
}

export type UploadArchiveResult =
    { ok: true; archiveId: string } | { ok: false; reason: string }

/**
 * Send the bytes to the BFF preview store. Always resolves: a missing route or a
 * dead API is a preview notice, not an exception the form has to catch.
 *
 * Trio exception: this is a raw `FormData` fetch (`/uploads/archives`) and
 * stays raw fetch — oRPC's JSON link cannot carry `FormData`. It gets no
 * endpoint alias and no `wrapWithInvalidations` mutation in
 * `domains/source/endpoints.ts` / `invalidations.ts`; only the release-policy
 * oRPC ops there are migrated.
 */
export async function uploadArchive(
    archiveId: string
): Promise<UploadArchiveResult> {
    const entry = entries.get(archiveId)
    if (entry === undefined) {
        return { ok: false, reason: 'The file is no longer in this tab.' }
    }

    const form = new FormData()
    form.set('archiveId', entry.archiveId)
    form.set('file', entry.file, entry.fileName)

    let problem: string | null = null
    try {
        const response = await fetch(`${browserApiOrigin()}/uploads/archives`, {
            method: 'POST',
            body: form,
            credentials: 'include',
        })
        if (response.status === 404) {
            problem = 'This build has no archive upload route yet.'
        } else if (!response.ok) {
            problem = await messageOf(response)
        }
    } catch {
        problem = 'The API could not be reached.'
    }

    const stored = entries.get(archiveId)
    if (stored !== undefined) {
        stored.remote = problem === null
        stored.serverProblem = problem
        publish()
    }
    return problem === null
        ? { ok: true, archiveId }
        : { ok: false, reason: problem }
}

async function messageOf(response: Response): Promise<string> {
    try {
        const body: unknown = await response.json()
        if (
            typeof body === 'object' &&
            body !== null &&
            'message' in body &&
            typeof body.message === 'string'
        ) {
            return body.message
        }
    } catch {
        // A non-JSON error page: the status is all that is left to say.
    }
    return `The upload was refused (${String(response.status)}).`
}
