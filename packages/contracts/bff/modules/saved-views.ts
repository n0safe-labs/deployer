import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Saved views, recents and favourites — the caller's own discovery shortcuts
 * (D06, migrations 0194–0196).
 *
 * ── WHY THE SCREEN VOCABULARY IS CLOSED HERE ────────────────────────────────
 * A saved view is a named filter map for one list screen. The screens are a
 * product list (`services`, `releases`, `incidents`, `logs`, `audit`,
 * `databases`, `storage`, `builds`, `previews`, `requests`, `schedules`,
 * `inbox`, plus the auth-audit screen `accessAudit`), and
 * `savedViewAllowedFilterKeys` names the URL parameters each screen actually
 * reads, extracted from the dashboard list pages:
 *
 * - `services` — `q`, `under`, `kind`, `status`, `group`, `sort`
 *   (`apps/dashboard/src/app/(app)/services/page.tsx`, the `LIST` url-state
 *   schema; the page's localStorage views apply exactly this set, mapping
 *   their legacy `project` field onto `under`). `offset`/`limit` are
 *   pagination, not filters, and `new`/`image` are one-shot create-sheet
 *   triggers, so none of them belongs in a view.
 * - `releases` — `q`, `status`, `env`, `service`, `sort`
 *   (`apps/dashboard/src/app/(app)/releases/page.tsx`, `LIST`). `run` is a
 *   deep-link redirect to one release, not a filter, and `offset`/`limit`
 *   are pagination.
 * - `incidents` — `state`, `severity`, `service`, `window`
 *   (`apps/dashboard/src/app/(app)/inbox/incidents/page.tsx`, `LIST`). The
 *   screen has no `sort` parameter, and `offset`/`limit` are pagination.
 * - `logs` — `project`, `service`, `environment`, `deployment`, `level`,
 *   `stream`, `q`, `range` (`apps/dashboard/src/app/(app)/logs/page.tsx`,
 *   `FILTERS`). The URL filter names feed the explorer query through the logs
 *   domain mapping; saved views store those filter names, not the query body.
 * - `audit` — `q`, `action`, `actor`, `resource`, `project`, `service`,
 *   `from`, `to` (`apps/dashboard/src/app/(app)/audit/page.tsx`, `FILTERS`).
 *   The page has no sort or pagination URL parameters.
 * - `accessAudit` — the auth-audit screen's `FILTERS`:
 *   `action`, `actorId`, `targetId`, `group`, `resource`, `outcome`, `range`,
 *   `from`, `to` (`apps/dashboard/src/app/(app)/access/audit/page.tsx`).
 *   Pagination is not part of a saved view.
 * - The list screens wired in G07 store their own URL filter keys (pagination
 *   excluded); `organization` scope is the active tenant and is derived
 *   server-side, never from the request body.
 *
 * ── WHY A STORED VIEW CAN BE `stale` ────────────────────────────────────────
 * Filters outlive the screens that read them: a screen drops a parameter in
 * a refactor and every stored view naming it would silently apply only part
 * of itself. The BFF instead computes `stale`/`staleKeys` on read — a view
 * is stale when its screen is not in `savedViewScreens` or when any filter
 * key is outside the screen's allowed set — and never drops a key quietly.
 * `SavedView.screen` is therefore a plain string, not the enum: a stale row
 * must be representable so it can be reported (and deleted).
 *
 * ── WHY RECENTS AND FAVOURITES KEY ON THE RESOURCE ID ───────────────────────
 * Both shortcut lists identify a resource by `(kind, resourceId)` and carry
 * name/path snapshots. A rename upstream refreshes the snapshot on the next
 * open (recents) or leaves a cosmetic stale label (favourites); the identity
 * — and for favourites, the pin itself — survives the rename.
 *
 * Every exported symbol is prefixed `savedView…`/`recentResource…`/
 * `favouriteResource…`: the BFF barrel re-exports every module with
 * `export *`.
 */

export const savedViewScopes = ['user', 'project', 'organization'] as const
export type SavedViewScope = (typeof savedViewScopes)[number]

export const savedViewScreens = [
    'services',
    'releases',
    'incidents',
    'logs',
    'audit',
    'databases',
    'storage',
    'builds',
    'previews',
    'requests',
    'schedules',
    'inbox',
    'accessAudit',
] as const
export type SavedViewScreen = (typeof savedViewScreens)[number]

/**
 * The URL filter parameter names each screen reads. `sort` is included where
 * the screen has one because a saved view captures ordering alongside the
 * filters (the services screen's own views store it); pagination
 * (`offset`/`limit`) is deliberately absent everywhere.
 */
export const savedViewAllowedFilterKeys: Record<
    SavedViewScreen,
    readonly string[]
> = {
    services: ['q', 'under', 'kind', 'status', 'group', 'sort'],
    releases: ['q', 'status', 'env', 'service', 'sort'],
    incidents: ['state', 'severity', 'service', 'window'],
    logs: [
        'project',
        'service',
        'environment',
        'deployment',
        'level',
        'stream',
        'q',
        'range',
    ],
    audit: [
        'q',
        'action',
        'actor',
        'resource',
        'project',
        'service',
        'from',
        'to',
    ],
    databases: ['q', 'engine', 'status', 'project', 'sort'],
    storage: ['q', 'status', 'project'],
    builds: ['tab', 'project', 'state', 'repository'],
    previews: ['provider', 'status', 'project', 'service', 'connection'],
    requests: [
        'range',
        'host',
        'path',
        'method',
        'status',
        'statusClass',
        'service',
        'router',
    ],
    schedules: ['service', 'schedule'],
    inbox: ['q', 'state', 'kind', 'source', 'severity', 'owner', 'approval'],
    accessAudit: [
        'action',
        'actorId',
        'targetId',
        'group',
        'resource',
        'outcome',
        'range',
        'from',
        'to',
    ],
}

export const savedViewScopeSchema = z.enum(savedViewScopes)
export const savedViewScreenSchema = z.enum(savedViewScreens)

export const savedViewFiltersSchema = z.record(
    z.string(),
    z.union([
        z.string(),
        z.array(z.string()),
        z.number(),
        z.boolean(),
        z.null(),
    ])
)
export type SavedViewFilters = z.output<typeof savedViewFiltersSchema>

export const savedViewSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    scope: savedViewScopeSchema,
    /** Plain string: a screen that left the registry reads back as stale. */
    screen: z.string(),
    projectId: z.uuid().nullable(),
    /** The organization a `organization`-scope view belongs to; null otherwise. */
    organizationId: z.string().nullable(),
    filters: savedViewFiltersSchema,
    stale: z.boolean(),
    staleKeys: z.array(z.string()),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type SavedView = z.output<typeof savedViewSchema>

export const savedViewListQuerySchema = z.object({
    screen: savedViewScreenSchema.optional(),
    projectId: z.uuid().optional(),
})
export type SavedViewListQuery = z.output<typeof savedViewListQuerySchema>

export const savedViewListSchema = z.object({
    items: z.array(savedViewSchema),
})
export type SavedViewList = z.output<typeof savedViewListSchema>

/**
 * The name grammar: trimmed, non-empty, at most 120 characters (the table's
 * CHECK is the backstop). One rule here so the create and rename bodies
 * cannot drift.
 */
export const savedViewNameSchema = z.string().trim().min(1).max(120)

/**
 * A create body. `scope` decides the owner the server stamps: `user` forces
 * `projectId` null; `project` requires it and the caller's read access;
 * `organization` forbids `projectId` and the server derives the organization
 * from the active tenant (membership is checked server-side, never trusted
 * from the body).
 * Re-posting the same (owner, screen, name) upserts the filters and returns
 * the existing row — the create is idempotent per name by design.
 */
export const createSavedViewRequestSchema = z
    .object({
        name: savedViewNameSchema,
        scope: savedViewScopeSchema,
        projectId: z.uuid().nullable().optional(),
        /** Ignored by the server for organization views; the active tenant wins. */
        organizationId: z.string().nullable().optional(),
        screen: savedViewScreenSchema,
        filters: savedViewFiltersSchema,
    })
    .superRefine((value, context) => {
        if (value.scope === 'organization' && value.projectId != null) {
            context.addIssue({
                code: 'custom',
                message: 'an organization view has no project; omit projectId',
                path: ['projectId'],
            })
        }
        if (value.scope === 'project' && (value.projectId ?? null) === null) {
            context.addIssue({
                code: 'custom',
                message: 'a project view needs a projectId',
                path: ['projectId'],
            })
        }
        if (value.scope === 'user' && value.projectId != null) {
            context.addIssue({
                code: 'custom',
                message: 'a user view has no project; omit projectId',
                path: ['projectId'],
            })
        }
        if (value.scope !== 'organization' && value.organizationId != null) {
            context.addIssue({
                code: 'custom',
                message:
                    'only an organization view names an organization; omit organizationId',
                path: ['organizationId'],
            })
        }
    })
export type CreateSavedViewRequest = z.output<
    typeof createSavedViewRequestSchema
>

/** A rename and/or filter update. Scope, screen and project are immutable. */
export const updateSavedViewRequestSchema = z.object({
    name: savedViewNameSchema.optional(),
    filters: savedViewFiltersSchema.optional(),
})
export type UpdateSavedViewRequest = z.output<
    typeof updateSavedViewRequestSchema
>

export const savedViewDeletedSchema = z.object({
    deleted: z.literal(true),
})
export type SavedViewDeleted = z.output<typeof savedViewDeletedSchema>

export const recentResourceSchema = z.object({
    id: z.uuid(),
    kind: z.string(),
    resourceId: z.string(),
    name: z.string(),
    path: z.string(),
    lastOpenedAt: z.iso.datetime(),
    openCount: z.number().int().positive(),
})
export type RecentResource = z.output<typeof recentResourceSchema>

export const recordRecentResourceRequestSchema = z.object({
    kind: z.string().trim().min(1).max(64),
    resourceId: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    path: z.string().trim().min(1).max(500),
})
export type RecordRecentResourceRequest = z.output<
    typeof recordRecentResourceRequestSchema
>

export const recentResourceListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(10),
})
export type RecentResourceListQuery = z.output<
    typeof recentResourceListQuerySchema
>

export const recentResourceListSchema = z.object({
    items: z.array(recentResourceSchema),
})
export type RecentResourceList = z.output<typeof recentResourceListSchema>

export const favouriteResourceSchema = z.object({
    id: z.uuid(),
    kind: z.string(),
    resourceId: z.string(),
    name: z.string(),
    path: z.string(),
    createdAt: z.iso.datetime(),
})
export type FavouriteResource = z.output<typeof favouriteResourceSchema>

export const favouriteResourceRequestSchema = z.object({
    kind: z.string().trim().min(1).max(64),
    resourceId: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    path: z.string().trim().min(1).max(500),
})
export type FavouriteResourceRequest = z.output<
    typeof favouriteResourceRequestSchema
>

export const favouriteResourceListSchema = z.object({
    items: z.array(favouriteResourceSchema),
})
export type FavouriteResourceList = z.output<typeof favouriteResourceListSchema>

export const favouriteToggleResultSchema = z.object({
    favourited: z.boolean(),
    favourite: favouriteResourceSchema.nullable(),
})
export type FavouriteToggleResult = z.output<typeof favouriteToggleResultSchema>

const savedViewOps = standard.zod(savedViewSchema, 'savedView')
const savedViewsOps = standard.zod(savedViewListSchema, 'savedViews')
const deletedOps = standard.zod(savedViewDeletedSchema, 'savedViewDeleted')
const recentOps = standard.zod(recentResourceSchema, 'recentResource')
const recentsOps = standard.zod(recentResourceListSchema, 'recentResources')
const favouriteOps = standard.zod(favouriteResourceSchema, 'favouriteResource')
const favouritesOps = standard.zod(
    favouriteResourceListSchema,
    'favouriteResources'
)
const toggleOps = standard.zod(favouriteToggleResultSchema, 'favouriteToggle')

/** The caller's user views plus the project views they can read. */
export const savedViewListContract = savedViewsOps
    .list()
    .path('/saved-views')
    .input((b) => b.query(savedViewListQuerySchema))
    .output(savedViewListSchema)
    .summary('Saved views visible to the caller for one screen')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Save a view. Idempotent per (scope owner, screen, name): re-posting updates
 * the filters of the existing row and returns it (the procedure still answers
 * as a create; the client tolerates either status).
 */
export const savedViewCreateContract = savedViewOps
    .create()
    .path('/saved-views')
    .input((b) => b.body(createSavedViewRequestSchema))
    .output(savedViewSchema)
    .summary('Save a view, replacing the filters of a same-named view')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Rename and/or replace the filters of one visible view. */
export const savedViewUpdateContract = savedViewOps
    .patch()
    .path('/saved-views/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(updateSavedViewRequestSchema)
    )
    .output(savedViewSchema)
    .summary('Rename a saved view or replace its filters')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete one view the caller owns (user scope) or can see (project scope). */
export const savedViewDeleteContract = deletedOps
    .delete()
    .path('/saved-views/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(savedViewDeletedSchema)
    .summary('Delete a saved view')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The caller's most recently opened resources, newest first. */
export const recentResourceListContract = recentsOps
    .list()
    .path('/recent-resources')
    .input((b) => b.query(recentResourceListQuerySchema))
    .output(recentResourceListSchema)
    .summary('The caller’s recent resources, newest first')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Record an open: bumps the count and refreshes the snapshot. */
export const recentResourceRecordContract = recentOps
    .create()
    .path('/recent-resources')
    .input((b) => b.body(recordRecentResourceRequestSchema))
    .output(recentResourceSchema)
    .summary('Record that the caller opened a resource')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove one of the caller's own recents. */
export const recentResourceDeleteContract = deletedOps
    .delete()
    .path('/recent-resources/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(savedViewDeletedSchema)
    .summary('Remove a recent resource')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The caller's pinned resources. */
export const favouriteResourceListContract = favouritesOps
    .list()
    .path('/favourite-resources')
    // Zero-input GET: the direct form is the one the built contract reaches
    // (see modules/zero-input-get.spec.ts).
    .input(z.object({}).optional())
    .output(favouriteResourceListSchema)
    .summary('The caller’s favourite resources')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Pin a resource. Idempotent on (user, kind, resourceId). */
export const favouriteResourceCreateContract = favouriteOps
    .create()
    .path('/favourite-resources')
    .input((b) => b.body(favouriteResourceRequestSchema))
    .output(favouriteResourceSchema)
    .summary('Favourite a resource')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Unpin one of the caller's own favourites. */
export const favouriteResourceDeleteContract = deletedOps
    .delete()
    .path('/favourite-resources/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(savedViewDeletedSchema)
    .summary('Remove a favourite resource')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Pin when absent, unpin when present; answers which happened. */
export const favouriteResourceToggleContract = toggleOps
    .create()
    .path('/favourite-resources/toggle')
    .input((b) => b.body(favouriteResourceRequestSchema))
    .output(favouriteToggleResultSchema)
    .summary('Toggle a favourite')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const savedViewsContract = oc.router({
    list: savedViewListContract,
    create: savedViewCreateContract,
    update: savedViewUpdateContract,
    remove: savedViewDeleteContract,
    recentList: recentResourceListContract,
    recordRecent: recentResourceRecordContract,
    removeRecent: recentResourceDeleteContract,
    favouriteList: favouriteResourceListContract,
    favouriteCreate: favouriteResourceCreateContract,
    favouriteRemove: favouriteResourceDeleteContract,
    favouriteToggle: favouriteResourceToggleContract,
})

export type SavedViewsContract = typeof savedViewsContract
