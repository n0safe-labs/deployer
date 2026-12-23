import { createHash, randomBytes } from 'node:crypto'
import {
    closeSync,
    chmodSync,
    constants,
    existsSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    LAST_GOOD_INGRESS_DEFAULT_LANE,
    LAST_GOOD_INGRESS_SCHEMA_VERSION,
    lastGoodIngressContentSchema,
    lastGoodIngressEntrySchema,
    lastGoodIngressHashSchema,
    lastGoodIngressLaneSchema,
    type LastGoodIngressContent,
    type LastGoodIngressEntry,
    type LastGoodIngressStatus,
} from '@deployer/node-agent-contracts/node/last-good-ingress'

/** The node's durable last-good ingress cache could not be read, validated or written. */
export class LastGoodIngressStoreError extends domainError(
    'LastGoodIngressStoreError',
    'dependency_missing'
)<{
    readonly operation: string
    readonly lane?: string | null
    readonly detailKind?: 'missing' | 'corrupt' | 'invalid' | 'io'
    readonly reason?: string | null
    readonly manualPath?: string | null
}>() {
    override publicMessage() {
        const detail = this.reason ? `: ${this.reason}` : ''
        const manual = this.manualPath ? ` Manual path: ${this.manualPath}` : ''
        return `The node's last-good ingress store failed during ${this.operation}${detail}${manual}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'last_good_ingress_store_error',
            operation: this.operation,
            lane: this.lane ?? null,
            detailKind: this.detailKind ?? 'io',
            reason: this.reason ?? null,
            manualPath: this.manualPath ?? null,
        }
    }
}

/** Filesystem operations used by the durable save path; injectable for failure/ordering tests. */
export type LastGoodIngressFsOps = {
    readonly openSync: (
        path: string,
        flags: string | number,
        mode?: number
    ) => number
    readonly writeFileSync: (
        fd: number,
        data: string,
        options: { readonly encoding: 'utf8' }
    ) => void
    readonly fsyncSync: (fd: number) => void
    readonly closeSync: (fd: number) => void
    readonly chmodSync: (path: string, mode: number) => void
    readonly renameSync: (from: string, to: string) => void
    readonly rmSync: (
        path: string,
        options: { readonly force: boolean }
    ) => void
    readonly mkdirSync: (
        path: string,
        options: { readonly recursive: boolean; readonly mode: number }
    ) => void
}

const DEFAULT_FS_OPS: LastGoodIngressFsOps = {
    openSync: (path, flags, mode) => openSync(path, flags, mode),
    writeFileSync: (fd, data, options) => {
        writeFileSync(fd, data, options)
    },
    fsyncSync: (fd) => fsyncSync(fd),
    closeSync: (fd) => closeSync(fd),
    chmodSync: (path, mode) => chmodSync(path, mode),
    renameSync: (from, to) => renameSync(from, to),
    rmSync: (path, options) => rmSync(path, options),
    mkdirSync: (path, options) => mkdirSync(path, options),
}

function isUnsupportedDirectoryFsync(cause: unknown): boolean {
    const code =
        typeof cause === 'object' && cause !== null && 'code' in cause
            ? String((cause as { code?: unknown }).code ?? '')
            : ''
    if (
        code === 'EINVAL' ||
        code === 'ENOTSUP' ||
        code === 'EOPNOTSUPP' ||
        code === 'EBADF'
    ) {
        return true
    }
    return (
        process.platform === 'win32' &&
        (code === 'EISDIR' || code === 'EPERM' || code === 'EACCES')
    )
}

export type LastGoodIngressSaveInput = {
    readonly lane?: string
    readonly schemaVersion?: number
    readonly content: unknown
    readonly contentHash?: string
    readonly savedAt?: number | string | Date
    readonly source?: string
    readonly generation?: number
}

export type LastGoodIngressStoreShape = {
    readonly save: (
        input: LastGoodIngressSaveInput
    ) => Effect.Effect<LastGoodIngressEntry, LastGoodIngressStoreError>
    readonly read: (
        lane?: string
    ) => Effect.Effect<LastGoodIngressEntry, LastGoodIngressStoreError>
    readonly status: (
        lane?: string
    ) => Effect.Effect<LastGoodIngressStatus, LastGoodIngressStoreError>
    readonly list: () => Effect.Effect<
        readonly LastGoodIngressEntry[],
        LastGoodIngressStoreError
    >
}

type ParsedFile =
    | { readonly kind: 'absent' }
    | { readonly kind: 'corrupt'; readonly reason: string }
    | { readonly kind: 'present'; readonly entry: LastGoodIngressEntry }

function causeText(cause: unknown): string {
    const text =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' &&
                cause !== null &&
                'message' in cause &&
                typeof (cause as { message?: unknown }).message === 'string'
              ? (cause as { message: string }).message
              : String(cause)
    const trimmed = text.replace(/\s+/g, ' ').trim()
    const bounded = trimmed.length === 0 ? 'unknown failure' : trimmed
    return bounded.length > 500 ? `${bounded.slice(0, 499)}…` : bounded
}

function firstIssue(error: {
    readonly issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
}): string {
    const issue = error.issues[0]
    if (issue === undefined) return 'The entry is malformed.'
    const path = issue.path.map(String).join('.')
    return `${path === '' ? 'entry' : path}: ${issue.message}`
}

function canonicalValue(value: unknown, depth = 0): unknown {
    if (depth > 64) return null
    if (Array.isArray(value)) {
        return value.map((entry) => canonicalValue(entry, depth + 1))
    }
    if (value !== null && typeof value === 'object') {
        const output: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) {
                output[key] = canonicalValue(entry, depth + 1)
            }
        }
        return output
    }
    return value
}

/** Deterministic JSON (object keys recursively sorted) shared with the fleet content hash. */
export function canonicalLastGoodIngressJson(content: unknown): string {
    const json: unknown = JSON.stringify(canonicalValue(content))
    return typeof json === 'string' ? json : 'null'
}

export function lastGoodIngressContentHash(content: unknown): string {
    return createHash('sha256')
        .update(canonicalLastGoodIngressJson(content), 'utf8')
        .digest('hex')
}

function normalizeSavedAt(value: unknown): number | null {
    if (value instanceof Date) {
        const ms = value.getTime()
        return Number.isFinite(ms) && ms >= 0 && Number.isSafeInteger(ms)
            ? ms
            : null
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) &&
            value >= 0 &&
            Number.isSafeInteger(value)
            ? value
            : null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length === 0) return null
        const ms = Date.parse(trimmed)
        return Number.isFinite(ms) && ms >= 0 && Number.isSafeInteger(ms)
            ? ms
            : null
    }
    return null
}

/**
 * Durable on-disk last-good ingress store. One owner-only JSON file per lane,
 * written with a temp file + atomic rename so a failed write never clobbers the
 * previous valid configuration. Missing and corrupt files are explicit typed
 * failures/statuses, never an empty document.
 */
export class LastGoodIngressStore extends Context.Service<
    LastGoodIngressStore,
    LastGoodIngressStoreShape
>()('node-agent/LastGoodIngressStore') {
    static readonly live = class LastGoodIngressStoreImpl implements LastGoodIngressStoreShape {
        private readonly fsOps: LastGoodIngressFsOps

        constructor(
            private readonly directory: string,
            fsOps: Partial<LastGoodIngressFsOps> = {}
        ) {
            this.fsOps = { ...DEFAULT_FS_OPS, ...fsOps }
        }

        private ensureDirectory(): void {
            this.fsOps.mkdirSync(this.directory, {
                recursive: true,
                mode: 0o700,
            })
            this.fsOps.chmodSync(this.directory, 0o700)
        }

        private fsyncDirectory(): void {
            let fd: number | null = null
            try {
                fd = this.fsOps.openSync(this.directory, constants.O_RDONLY)
                this.fsOps.fsyncSync(fd)
            } catch (cause) {
                if (!isUnsupportedDirectoryFsync(cause)) throw cause
            } finally {
                if (fd !== null) {
                    try {
                        this.fsOps.closeSync(fd)
                    } catch {
                        // Closing the directory handle must not mask the fsync outcome.
                    }
                }
            }
        }

        private fileFor(lane: string): string {
            return join(this.directory, `${lane}.json`)
        }

        private laneOrThrow(laneInput: string | undefined): string {
            const lane = (laneInput ?? LAST_GOOD_INGRESS_DEFAULT_LANE).trim()
            const parsed = lastGoodIngressLaneSchema.safeParse(lane)
            if (!parsed.success) {
                throw new LastGoodIngressStoreError({
                    operation: 'lane',
                    lane,
                    detailKind: 'invalid',
                    reason: 'The last-good ingress lane must match ^[a-z0-9][a-z0-9._-]{0,127}$.',
                })
            }
            return parsed.data
        }

        private parseFile(lane: string): ParsedFile {
            const path = this.fileFor(lane)
            if (!existsSync(path)) return { kind: 'absent' }
            let raw: string
            try {
                raw = readFileSync(path, 'utf8')
            } catch (cause) {
                throw new LastGoodIngressStoreError({
                    operation: 'read',
                    lane,
                    detailKind: 'io',
                    reason: `The cached file could not be read: ${causeText(cause)}`,
                })
            }
            let parsedJson: unknown
            try {
                parsedJson = JSON.parse(raw) as unknown
            } catch {
                return {
                    kind: 'corrupt',
                    reason: `The cached last-good ingress file for lane '${lane}' is not valid JSON.`,
                }
            }
            const parsedEntry = lastGoodIngressEntrySchema.safeParse(parsedJson)
            if (!parsedEntry.success) {
                return {
                    kind: 'corrupt',
                    reason: `The cached last-good ingress file for lane '${lane}' is invalid: ${firstIssue(parsedEntry.error)}`,
                }
            }
            if (parsedEntry.data.lane !== lane) {
                return {
                    kind: 'corrupt',
                    reason: `The cached last-good ingress file names lane '${parsedEntry.data.lane}' but was found under '${lane}'.`,
                }
            }
            const computedHash = lastGoodIngressContentHash(
                parsedEntry.data.content
            )
            if (computedHash !== parsedEntry.data.contentHash) {
                return {
                    kind: 'corrupt',
                    reason: `The cached last-good ingress content hash for lane '${lane}' does not match its content.`,
                }
            }
            return { kind: 'present', entry: parsedEntry.data }
        }

        save(
            input: LastGoodIngressSaveInput
        ): ReturnType<LastGoodIngressStoreShape['save']> {
            return Effect.try({
                try: () => {
                    const lane = this.laneOrThrow(input.lane)
                    const parsedContent =
                        lastGoodIngressContentSchema.safeParse(input.content)
                    if (!parsedContent.success) {
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'invalid',
                            reason: `The last-good ingress content is invalid: ${firstIssue(parsedContent.error)}`,
                        })
                    }
                    const contentHash = lastGoodIngressContentHash(
                        parsedContent.data
                    )
                    if (input.contentHash !== undefined) {
                        const parsedHash = lastGoodIngressHashSchema.safeParse(
                            input.contentHash
                        )
                        if (
                            !parsedHash.success ||
                            parsedHash.data !== contentHash
                        ) {
                            throw new LastGoodIngressStoreError({
                                operation: 'save',
                                lane,
                                detailKind: 'invalid',
                                reason: 'The supplied contentHash does not match the SHA-256 hash of the validated content.',
                            })
                        }
                    }
                    const schemaVersion =
                        input.schemaVersion ?? LAST_GOOD_INGRESS_SCHEMA_VERSION
                    if (
                        !Number.isInteger(schemaVersion) ||
                        schemaVersion < 1 ||
                        schemaVersion > 100
                    ) {
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'invalid',
                            reason: 'The schemaVersion must be an integer between 1 and 100.',
                        })
                    }
                    const savedAtInput = input.savedAt ?? Date.now()
                    const savedAt = normalizeSavedAt(savedAtInput)
                    if (savedAt === null) {
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'invalid',
                            reason: 'The savedAt must be a valid non-negative epoch millisecond timestamp, Date or ISO string.',
                        })
                    }
                    let generation = input.generation
                    if (generation === undefined) {
                        const existing = this.parseFile(lane)
                        generation =
                            existing.kind === 'present'
                                ? existing.entry.generation + 1
                                : 1
                    }
                    if (!Number.isSafeInteger(generation) || generation < 0) {
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'invalid',
                            reason: 'The generation must be a non-negative safe integer.',
                        })
                    }
                    const parsedEntry = lastGoodIngressEntrySchema.safeParse({
                        lane,
                        schemaVersion,
                        content: parsedContent.data,
                        contentHash,
                        savedAt,
                        source: input.source ?? 'node-agent',
                        generation,
                    })
                    if (!parsedEntry.success) {
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'invalid',
                            reason: `The last-good ingress entry is invalid: ${firstIssue(parsedEntry.error)}`,
                        })
                    }
                    const entry = parsedEntry.data
                    this.ensureDirectory()
                    const path = this.fileFor(lane)
                    const tempPath = join(
                        this.directory,
                        `.${lane}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`
                    )
                    let fd: number | null = null
                    let renamed = false
                    try {
                        fd = this.fsOps.openSync(tempPath, 'wx', 0o600)
                        this.fsOps.writeFileSync(
                            fd,
                            `${JSON.stringify(entry, null, 2)}\n`,
                            { encoding: 'utf8' }
                        )
                        this.fsOps.chmodSync(tempPath, 0o600)
                        this.fsOps.fsyncSync(fd)
                        this.fsOps.closeSync(fd)
                        fd = null
                        this.fsOps.renameSync(tempPath, path)
                        renamed = true
                        this.fsyncDirectory()
                    } catch (cause) {
                        if (fd !== null) {
                            try {
                                this.fsOps.closeSync(fd)
                            } catch {
                                // Closing the temp handle must not mask the write error.
                            }
                        }
                        if (!renamed) {
                            try {
                                this.fsOps.rmSync(tempPath, { force: true })
                            } catch {
                                // The original file is untouched; surface the write error.
                            }
                        }
                        throw new LastGoodIngressStoreError({
                            operation: 'save',
                            lane,
                            detailKind: 'io',
                            reason: `The last-good ingress file could not be written atomically: ${causeText(cause)}`,
                        })
                    }
                    return entry
                },
                catch: (cause) =>
                    cause instanceof LastGoodIngressStoreError
                        ? cause
                        : new LastGoodIngressStoreError({
                              operation: 'save',
                              detailKind: 'io',
                              reason: causeText(cause),
                          }),
            })
        }

        read(
            laneInput?: string
        ): ReturnType<LastGoodIngressStoreShape['read']> {
            return Effect.try({
                try: () => {
                    const lane = this.laneOrThrow(laneInput)
                    const parsed = this.parseFile(lane)
                    if (parsed.kind === 'absent') {
                        throw new LastGoodIngressStoreError({
                            operation: 'read',
                            lane,
                            detailKind: 'missing',
                            reason: `No last-good ingress is cached for lane '${lane}'.`,
                        })
                    }
                    if (parsed.kind === 'corrupt') {
                        throw new LastGoodIngressStoreError({
                            operation: 'read',
                            lane,
                            detailKind: 'corrupt',
                            reason: parsed.reason,
                        })
                    }
                    return parsed.entry
                },
                catch: (cause) =>
                    cause instanceof LastGoodIngressStoreError
                        ? cause
                        : new LastGoodIngressStoreError({
                              operation: 'read',
                              detailKind: 'io',
                              reason: causeText(cause),
                          }),
            })
        }

        status(
            laneInput?: string
        ): ReturnType<LastGoodIngressStoreShape['status']> {
            return Effect.try({
                try: () => {
                    const lane = this.laneOrThrow(laneInput)
                    const parsed = this.parseFile(lane)
                    if (parsed.kind === 'absent') {
                        return {
                            lane,
                            presence: 'absent' as const,
                            schemaVersion: null,
                            contentHash: null,
                            savedAt: null,
                            source: null,
                            generation: null,
                            reason: `No last-good ingress is cached for lane '${lane}'.`,
                        }
                    }
                    if (parsed.kind === 'corrupt') {
                        return {
                            lane,
                            presence: 'corrupt' as const,
                            schemaVersion: null,
                            contentHash: null,
                            savedAt: null,
                            source: null,
                            generation: null,
                            reason: parsed.reason,
                        }
                    }
                    return {
                        lane,
                        presence: 'present' as const,
                        schemaVersion: parsed.entry.schemaVersion,
                        contentHash: parsed.entry.contentHash,
                        savedAt: parsed.entry.savedAt,
                        source: parsed.entry.source,
                        generation: parsed.entry.generation,
                        reason: null,
                    }
                },
                catch: (cause) =>
                    cause instanceof LastGoodIngressStoreError
                        ? cause
                        : new LastGoodIngressStoreError({
                              operation: 'status',
                              detailKind: 'io',
                              reason: causeText(cause),
                          }),
            })
        }

        list(): ReturnType<LastGoodIngressStoreShape['list']> {
            return Effect.try({
                try: () => {
                    if (!existsSync(this.directory)) return []
                    const entries: LastGoodIngressEntry[] = []
                    const dirEntries = readdirSync(this.directory, {
                        withFileTypes: true,
                    }).sort((left, right) =>
                        left.name.localeCompare(right.name)
                    )
                    for (const dirEntry of dirEntries) {
                        if (
                            !dirEntry.isFile() ||
                            dirEntry.name.startsWith('.') ||
                            !dirEntry.name.endsWith('.json')
                        ) {
                            continue
                        }
                        const lane = this.laneOrThrow(
                            dirEntry.name.slice(0, -'.json'.length)
                        )
                        const parsed = this.parseFile(lane)
                        if (parsed.kind === 'corrupt') {
                            throw new LastGoodIngressStoreError({
                                operation: 'list',
                                lane,
                                detailKind: 'corrupt',
                                reason: parsed.reason,
                            })
                        }
                        if (parsed.kind === 'present') {
                            entries.push(parsed.entry)
                        }
                    }
                    return entries
                },
                catch: (cause) =>
                    cause instanceof LastGoodIngressStoreError
                        ? cause
                        : new LastGoodIngressStoreError({
                              operation: 'list',
                              detailKind: 'io',
                              reason: causeText(cause),
                          }),
            })
        }
    }
}

export type {
    LastGoodIngressContent,
    LastGoodIngressEntry,
    LastGoodIngressStatus,
}
