import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Global search — one permission-aware read across the console's kinds.
 *
 * ── WHY THE SERVER OWNS THE VISIBILITY ──────────────────────────────────────
 * Search is the one surface where a leak is invisible: a row from a project the
 * caller cannot open, returned by a name match, proves the row exists. Every kind
 * is therefore narrowed server-side to what the caller may already read through
 * its own screen (organization tenant, project membership, platform role), and
 * `counts` count only those visible rows. The client never names a scope.
 *
 * ── WHY `path` IS A DASHBOARD ROUTE, NOT A URL ──────────────────────────────
 * The BFF owns the mapping from kind + id to the console route that opens the
 * row, the same rule the Board's `to` follows: a page that moves is one change
 * here, not a hunt through every client.
 *
 * ── WHY AN EMPTY QUERY IS A RESULT AND NOT AN ERROR ─────────────────────────
 * The search box fires on every keystroke, including the cleared one. `q: ''`
 * (or omitted, or whitespace) answers the zero response so the palette can
 * render "nothing to search" without an error state.
 */
export const searchKinds = [
    'project',
    'service',
    'release',
    'database',
    'domain',
    'incident',
    'schedule',
    'preview',
    'runbook',
    'template',
] as const
export const searchKindSchema = z.enum(searchKinds)
export type SearchKind = z.output<typeof searchKindSchema>

export const searchResultItemSchema = z.object({
    id: z.string(),
    kind: searchKindSchema,
    name: z.string(),
    /** A dashboard route that opens this row, e.g. `/services/<id>`. */
    path: z.string(),
    /** One real human field of the row (type, status, engine…), or null when it has none. */
    subtitle: z.string().nullable(),
    /** The project the row belongs to; null for kinds that have no project. */
    projectId: z.string().nullable(),
    /**
     * Match quality against the query: 300 exact, 200 prefix, 150 word-prefix,
     * 100 contains. Zero-scoring rows are never returned.
     */
    score: z.number().int(),
})
export type SearchResultItem = z.output<typeof searchResultItemSchema>

export const searchResponseSchema = z.object({
    /** The query as searched: trimmed, capped at 100 characters. */
    query: z.string(),
    /** Sum of `counts`: every matching VISIBLE row, before any per-kind slice or page. */
    total: z.number().int(),
    /** Matching visible rows per kind, counted BEFORE `limitPerKind` slicing or paging. */
    counts: z.record(searchKindSchema, z.number().int()),
    /**
     * The merged ranked list: each kind sliced to `limitPerKind` in the legacy
     * mode, or one globally ranked page when `offset`/`limit` are present.
     */
    items: z.array(searchResultItemSchema),
})
export type SearchResponse = z.output<typeof searchResponseSchema>

/**
 * The search input. `q` defaults to the empty query (the zero response);
 * `limitPerKind` is clamped server-side to 1..20, default 5.
 *
 * The optional `kind` and `projectId` filters narrow every count/total/item to
 * visible rows only (an unreadable project answers the zero response, never an
 * oracle). When `offset` or `limit` is present the ranked list is paged
 * globally (limit 1..100, default 20); when both are absent the historical
 * per-kind `limitPerKind` composition is preserved.
 */
export const searchRequestQuerySchema = z.object({
    q: z.string().trim().max(100).default(''),
    limitPerKind: z.coerce.number().int().optional(),
    kind: searchKindSchema.optional(),
    projectId: z.uuid().optional(),
    offset: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})
export type SearchRequestQuery = z.output<typeof searchRequestQuerySchema>

const searchOps = standard.zod(searchResponseSchema, 'search')

export const searchGetContract = searchOps
    .list()
    .path('/search')
    .input((b) => b.query(searchRequestQuerySchema))
    .output(searchResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const searchContract = oc.router({
    get: searchGetContract,
})
