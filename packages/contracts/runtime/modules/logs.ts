import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    runtimeLogLevelSchema,
    runtimeLogLineSchema,
    runtimeLogStreamSchema,
    type RuntimeLogLevel,
    type RuntimeLogStream,
} from './observability'

/**
 * The cross-service log explorer.
 *
 * ── WHY A SEPARATE READ FROM `observability.logs` ───────────────────────────
 * `observability.logs` answers "the history of ONE service" and takes a service id
 * the BFF has already authorized through the project read. The explorer answers a
 * different question ("what did these services write in this window") and is
 * bounded by the service ids the BFF resolved as visible to the caller. The store
 * is the same table; the predicate and the fan-in are what differ.
 *
 * ── WHY THE CALLER NAMES THE SERVICES ───────────────────────────────────────
 * The runtime cannot see the project tier's membership rows, so it must not
 * decide who may read a service. The BFF resolves the caller's visible services
 * first and sends their ids; the runtime returns only lines of those services.
 * `projectId` is an optional narrowing predicate, not the authorization.
 */
export const logsExplorerQuerySchema = z.object({
    /** Services to include. The BFF sends the ids the caller may see; empty is refused. */
    serviceIds: z.array(z.uuid()).min(1).max(200),
    /** Narrowing only: the labels the collector copied onto the line. */
    projectId: z.uuid().optional(),
    /** Narrow to lines collected on one node; absent means every node. */
    nodeId: z.string().trim().min(1).max(128).optional(),
    /** One deployment's replicas across every selected service. */
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    levels: z.array(runtimeLogLevelSchema).min(1).max(3).optional(),
    streams: z.array(runtimeLogStreamSchema).min(1).max(2).optional(),
    /**
     * Structured search (up to 512 characters). Bare terms and `"quoted
     * phrases"` match the message case-insensitively; `-term` / `-"phrase"`
     * exclude matches; `level:`, `stream:`, `environment:`, `deployment:`,
     * `project:` and `container:` filter those columns. Unknown `key:value`
     * and malformed values stay literal terms; an unclosed quote reads the
     * rest of the query as one phrase. See `parseLogSearchQuery`.
     */
    search: z.string().trim().min(1).max(512).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    /** Older-than cursor for paging backwards; the newest page leaves it absent. */
    before: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type LogsExplorerQuery = z.output<typeof logsExplorerQuerySchema>

/**
 * ── STRUCTURED SEARCH GRAMMAR ───────────────────────────────────────────────
 * `parseLogSearchQuery` turns the `search` string into AND-ed terms and field
 * filters. The grammar is intentionally small and forgiving:
 *
 * - Whitespace separates tokens. A token is a bare term, a quoted phrase, a
 *   negated term/phrase, or a known `field:value` filter.
 * - Bare terms and quoted phrases match as case-insensitive substrings of the
 *   message (`"connection reset"` keeps its space).
 * - A leading `-` negates a term or quoted phrase (`-timeout`, `-"bad host"`).
 *   Field filters are not negated: `-level:error` is a negated literal term.
 * - Filters: `level:info|warn|error`, `stream:stdout|stderr`,
 *   `environment:<name>`, `deployment:<uuid>`, `project:<uuid>`, and
 *   `container:<id-or-name>` (case-insensitive id or name). A filter value
 *   may be quoted (`environment:"prod east"`).
 * - Unknown `key:value`, a known field with an empty or invalid value (for
 *   example `level:banana` or `project:not-a-uuid`), and a stray colon all
 *   stay literal terms rather than silently dropping input.
 * - An unclosed quote reads the remainder of the query as one phrase; an empty
 *   quoted phrase is ignored. Parsing never throws.
 * - Multiple filters and terms are combined with AND, matching the SQL
 *   predicate the repository applies.
 */
export const logSearchFields = [
    'level',
    'stream',
    'environment',
    'deployment',
    'project',
    'container',
] as const
export type LogSearchField = (typeof logSearchFields)[number]

/** One message term: positive requires the substring, negative excludes it. */
export type LogSearchTerm = {
    readonly value: string
    readonly negated: boolean
    readonly quoted: boolean
}

/** One column filter parsed from the search string. */
export type LogSearchFilter =
    | { readonly field: 'level'; readonly value: RuntimeLogLevel }
    | { readonly field: 'stream'; readonly value: RuntimeLogStream }
    | {
          readonly field: 'environment' | 'deployment' | 'project' | 'container'
          readonly value: string
      }

export type ParsedLogSearchQuery = {
    readonly terms: readonly LogSearchTerm[]
    readonly filters: readonly LogSearchFilter[]
}

function isSearchSpace(char: string): boolean {
    return /\s/.test(char)
}

/** Read a quoted value starting after the opening quote; unclosed consumes the rest. */
function readQuoted(
    input: string,
    start: number
): { value: string; next: number } {
    let index = start
    while (index < input.length && input[index] !== '"') index += 1
    if (index >= input.length) {
        return { value: input.slice(start), next: input.length }
    }
    return { value: input.slice(start, index), next: index + 1 }
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function filterOf(field: string, rawValue: string): LogSearchFilter | null {
    const value = rawValue.trim()
    if (value === '') return null
    switch (field) {
        case 'level': {
            const level = value.toLowerCase()
            return level === 'info' || level === 'warn' || level === 'error'
                ? { field: 'level', value: level }
                : null
        }
        case 'stream': {
            const stream = value.toLowerCase()
            return stream === 'stdout' || stream === 'stderr'
                ? { field: 'stream', value: stream }
                : null
        }
        case 'environment':
            return { field: 'environment', value }
        case 'deployment':
        case 'project':
            return UUID_PATTERN.test(value)
                ? { field, value: value.toLowerCase() }
                : null
        case 'container':
            return { field: 'container', value }
        default:
            return null
    }
}

/**
 * Parse the explorer's search string. See the grammar block above; the parser
 * is total (never throws) so malformed input degrades to literal terms.
 */
export function parseLogSearchQuery(search: string): ParsedLogSearchQuery {
    const terms: LogSearchTerm[] = []
    const filters: LogSearchFilter[] = []
    let index = 0
    while (index < search.length) {
        while (index < search.length && isSearchSpace(search[index] ?? '')) {
            index += 1
        }
        if (index >= search.length) break
        const tokenStart = index
        let negated = false
        if (
            search[index] === '-' &&
            index + 1 < search.length &&
            !isSearchSpace(search[index + 1] ?? '')
        ) {
            negated = true
            index += 1
        }
        if (search[index] === '"') {
            const quoted = readQuoted(search, index + 1)
            index = quoted.next
            if (quoted.value.trim() !== '') {
                terms.push({
                    value: quoted.value,
                    negated,
                    quoted: true,
                })
            }
            continue
        }
        if (negated) {
            let end = index
            while (end < search.length && !isSearchSpace(search[end] ?? '')) {
                end += 1
            }
            const value = search.slice(index, end)
            index = end
            if (value !== '') {
                terms.push({ value, negated: true, quoted: false })
            }
            continue
        }
        let cursor = index
        while (
            cursor < search.length &&
            !isSearchSpace(search[cursor] ?? '') &&
            search[cursor] !== ':' &&
            search[cursor] !== '"'
        ) {
            cursor += 1
        }
        if (search[cursor] === ':') {
            const field = search.slice(index, cursor)
            const valueStart = cursor + 1
            let rawValue: string
            let end: number
            if (search[valueStart] === '"') {
                const quoted = readQuoted(search, valueStart + 1)
                rawValue = quoted.value
                end = quoted.next
            } else {
                let valueEnd = valueStart
                while (
                    valueEnd < search.length &&
                    !isSearchSpace(search[valueEnd] ?? '')
                ) {
                    valueEnd += 1
                }
                rawValue = search.slice(valueStart, valueEnd)
                end = valueEnd
            }
            const filter = filterOf(field, rawValue)
            index = end
            if (filter === null) {
                const literal = search.slice(tokenStart, end)
                if (literal !== '') {
                    terms.push({
                        value: literal,
                        negated: false,
                        quoted: false,
                    })
                }
            } else {
                filters.push(filter)
            }
            continue
        }
        let end = index
        while (end < search.length && !isSearchSpace(search[end] ?? '')) {
            end += 1
        }
        const value = search.slice(index, end)
        index = end
        if (value !== '') {
            terms.push({ value, negated: false, quoted: false })
        }
    }
    return { terms, filters }
}

/** The line fields the pure search predicate reads; mirrors the SQL columns. */
export type LogSearchLine = {
    readonly message: string
    readonly level: RuntimeLogLevel
    readonly stream: RuntimeLogStream
    readonly environment: string | null
    readonly deploymentId: string | null
    readonly projectId: string | null
    readonly containerId: string
    readonly containerName: string
}

/**
 * SQL-independent predicate matching the semantics `repository.explore` must
 * apply: all terms and filters AND together, message matching is
 * case-insensitive substring inclusion/exclusion, labels compare exactly and
 * container matches either the id or the name case-insensitively.
 */
export function matchesParsedLogSearch(
    line: LogSearchLine,
    parsed: ParsedLogSearchQuery
): boolean {
    const message = line.message.toLowerCase()
    for (const term of parsed.terms) {
        const matched = message.includes(term.value.toLowerCase())
        if (term.negated ? matched : !matched) return false
    }
    for (const filter of parsed.filters) {
        switch (filter.field) {
            case 'level':
                if (line.level !== filter.value) return false
                break
            case 'stream':
                if (line.stream !== filter.value) return false
                break
            case 'environment':
                if (line.environment !== filter.value) return false
                break
            case 'deployment':
                if (line.deploymentId !== filter.value) return false
                break
            case 'project':
                if (line.projectId !== filter.value) return false
                break
            case 'container': {
                const wanted = filter.value.toLowerCase()
                if (
                    line.containerId.toLowerCase() !== wanted &&
                    line.containerName.toLowerCase() !== wanted
                ) {
                    return false
                }
                break
            }
        }
    }
    return true
}

export const logsExplorerPageSchema = z.object({
    /** Newest last, the same projection the per-service history uses. */
    lines: z.array(runtimeLogLineSchema),
    /** The oldest timestamp when older lines may exist; null when the page is the end. */
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    /** When the store's retention window currently starts. */
    retentionFrom: z.string(),
    generatedAt: z.string(),
})
export type LogsExplorerPage = z.output<typeof logsExplorerPageSchema>

const logsExplorerOps = standard.zod(logsExplorerPageSchema, 'logsExplorer')

export const logsExplorerContract = logsExplorerOps
    .list()
    .path('/logs/explore')
    .summary('Read persisted logs across services')
    .input((b) => b.query(logsExplorerQuerySchema))
    .output(logsExplorerPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The fleet-wide durable log stream.
 *
 * It reads the same persisted `runtime_logs` rows as `explore`, across every node that wrote
 * them, and follows new persisted lines. `after`/`afterId` form an exclusive keyset cursor:
 * reconnect with the last emitted line's `occurredAt`/`id` and nothing is replayed twice.
 * `follow: false` emits the current matching rows and terminates with an `end` event carrying
 * the emitted count; `follow: true` keeps querying the store until the caller cancels.
 */
export const logsStreamQuerySchema = z.object({
    /** Services to include. The BFF sends the ids the caller may see; empty is refused. */
    serviceIds: z.array(z.uuid()).min(1).max(200),
    deploymentId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    containers: z.array(z.string().min(1)).max(100).optional(),
    levels: z.array(runtimeLogLevelSchema).min(1).max(3).optional(),
    streams: z.array(runtimeLogStreamSchema).min(1).max(2).optional(),
    search: z.string().trim().min(1).max(512).optional(),
    nodeId: z.string().trim().min(1).max(128).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    /** Exclusive keyset cursor: only rows newer than this instant (or id at that instant). */
    after: z.coerce.date().optional(),
    afterId: z.uuid().optional(),
    /** True keeps watching the store; false emits the current matching rows and ends. */
    follow: z.coerce.boolean().default(false),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type LogsStreamQuery = z.output<typeof logsStreamQuerySchema>

export const logsStreamEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('line'),
        line: runtimeLogLineSchema,
    }),
    z.object({
        type: z.literal('end'),
        emitted: z.number().int().nonnegative(),
        reason: z.enum(['caught-up']),
    }),
])
export type LogsStreamEvent = z.output<typeof logsStreamEventSchema>

const logsStreamOps = standard.zod(logsStreamEventSchema, 'logsStream')

export const logsStreamContract = logsStreamOps
    .list()
    .path('/logs/stream')
    .summary('Stream persisted logs across services and nodes')
    .input((b) => b.query(logsStreamQuerySchema))
    .output((b) => b.observable(logsStreamEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logsContract = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({ explore: logsExplorerContract, stream: logsStreamContract })

export type LogsContract = typeof logsContract
