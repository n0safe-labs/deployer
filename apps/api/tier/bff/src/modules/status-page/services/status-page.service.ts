import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type {
    StatusPageIncidentAdmin,
    StatusPageIncidentCreateInput,
    StatusPageIncidentUpdateCreateInput,
    StatusPageIncidentUpdateViewAdmin,
    StatusPageInvalidateInput,
    StatusPagePreview,
    StatusPagePreviewInput,
    StatusPageSubscribeInput,
    StatusPageValidateInput,
    StatusPageView,
} from '@deployer/bff-contracts'
import { statusPageSlugProblem } from '@deployer/bff-contracts'
import type {
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts'
import type { GroupTreeView } from '@deployer/project-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { failedSources } from '../../inbox/inbox-items/inbox-items'
import { IncidentService } from '../../inbox/services/incident/incident.service'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { StatusPageAdminSubscriberSuppressedError } from '../status-page-admin.errors'
import { StatusPageAdminStorePort } from '../status-page-admin.port'
import {
    STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH,
    subscriberAddressHash,
} from '../status-page-admin.rules'
import {
    StatusPageIncidentNotFoundError,
    StatusPageNotFoundError,
    StatusPageRootNotFoundError,
    StatusPageSlugInvalidError,
    StatusPageSlugTakenError,
    StatusPageSubscriptionAddressError,
    StatusPageSubscriptionTokenError,
} from '../status-page.errors'
import {
    composeStatusPageView,
    type StatusPagePersistedIncident,
} from '../status-page.model'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageEmailPort,
    StatusPageProjectPort,
    StatusPageStorePort,
    StatusPageWebhookPort,
    type StatusPageComponentView,
    type StatusPageIncidentRecord,
    type StatusPageIncidentUpdateRecord,
    type StatusPageRecord,
} from '../status-page.port'
import {
    generateSubscriptionToken,
    hashSubscriptionToken,
    SUBSCRIPTION_CONFIRM_TTL_MS,
    tokenMatchesHash,
} from '../status-page.tokens'

import type { AttentionClientsPort } from '../../attention/attention.clients.port'
import type { IncidentRepository } from '../../inbox/repositories/incident.repository'
import type { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'

/** The public page shows the first page of open incidents; the ledger caps a page at 100. */
const OPEN_INCIDENT_LIMIT = 100

/**
 * How long one anonymous answer is reused.
 *
 * A status page is read far more often than a probe runs (five minutes). Five seconds
 * collapses a burst of visitors into one project read and one fleet call without
 * hiding an incident for longer than a page reload; it is also the anonymous read's
 * rate limit, because there is no session to key a token bucket on.
 */
const PUBLIC_VIEW_CACHE_MS = 5_000

/** Bounded so arbitrary slugs cannot grow the cache forever. */
const PUBLIC_VIEW_CACHE_MAX = 128

type CachedView = {
    readonly at: number
    readonly view: StatusPageView
}

/** The four `statusPage.*` values, as stored (or defaulted). */
type StoredStatusPageSettings = {
    readonly enabled: boolean
    readonly slug: string
    readonly title: string
    readonly message: string
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function storedSettingsOf(
    tree: GroupTreeView,
    rootId: string
): StoredStatusPageSettings {
    const own = new Map(
        tree.settings
            .filter(
                (setting) =>
                    setting.groupId === rootId && setting.envKind === null
            )
            .map((setting) => [setting.key, setting.value])
    )
    return {
        enabled: own.get('statusPage.enabled') === true,
        slug: textOf(own.get('statusPage.slug')),
        title: textOf(own.get('statusPage.title')),
        message: textOf(own.get('statusPage.message')),
    }
}

/** Every group at or below the reserved roots, so an internal subtree is never published. */
function reservedSubtree(groups: GroupTreeView['groups']): Set<string> {
    const children = new Map<string, string[]>()
    for (const group of groups) {
        if (group.parentId === null) continue
        const holders = children.get(group.parentId)
        if (holders === undefined) children.set(group.parentId, [group.id])
        else holders.push(group.id)
    }
    const found = new Set(
        groups.filter((group) => group.reserved).map((group) => group.id)
    )
    const queue = [...found]
    while (queue.length > 0) {
        const id = queue.pop()
        if (id === undefined) break
        for (const child of children.get(id) ?? []) {
            if (found.has(child)) continue
            found.add(child)
            queue.push(child)
        }
    }
    return found
}

function rootOf(
    groups: GroupTreeView['groups'],
    requested: string | undefined
): GroupTreeView['groups'][number] | undefined {
    if (requested !== undefined) {
        return groups.find(
            (group) => group.id === requested && group.parentId === null
        )
    }
    return groups.find((group) => group.parentId === null)
}

/** Every group at or below `roots` — the preview's component bound (C09). */
function subtreeOfRoots(
    groups: GroupTreeView['groups'],
    roots: readonly string[]
): Set<string> {
    const children = new Map<string, string[]>()
    for (const group of groups) {
        if (group.parentId === null) continue
        const holders = children.get(group.parentId)
        if (holders === undefined) children.set(group.parentId, [group.id])
        else holders.push(group.id)
    }
    const found = new Set(roots)
    const queue = [...roots]
    while (queue.length > 0) {
        const id = queue.pop()
        if (id === undefined) break
        for (const child of children.get(id) ?? []) {
            if (found.has(child)) continue
            found.add(child)
            queue.push(child)
        }
    }
    return found
}

function toPersistedIncident(
    incident: StatusPageIncidentRecord,
    updates: readonly StatusPageIncidentUpdateRecord[]
): StatusPagePersistedIncident {
    return {
        title: incident.title,
        severity: incident.severity,
        openedAt: incident.openedAt.toISOString(),
        status: incident.status,
        updates: updates.map((update) => ({
            kind: update.kind,
            body: update.body,
            at: update.createdAt.toISOString(),
        })),
    }
}

function toAdminIncident(
    incident: StatusPageIncidentRecord,
    updates: readonly StatusPageIncidentUpdateRecord[]
): StatusPageIncidentAdmin {
    return {
        id: incident.id,
        incidentKey: incident.incidentKey,
        title: incident.title,
        status: incident.status,
        severity: incident.severity,
        openedAt: incident.openedAt.toISOString(),
        updates: updates.map((update) => ({
            id: update.id,
            kind: update.kind,
            body: update.body,
            authorUserId: update.authorUserId,
            at: update.createdAt.toISOString(),
        })),
    }
}

function toAdminUpdate(
    update: StatusPageIncidentUpdateRecord
): StatusPageIncidentUpdateViewAdmin {
    return {
        id: update.id,
        kind: update.kind,
        body: update.body,
        authorUserId: update.authorUserId,
        at: update.createdAt.toISOString(),
    }
}

const SUBSCRIBER_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The page row an incident/subscription write lands on. */
type ResolvedPage = StatusPageRecord

export type StatusPageServiceShape = {
    readonly get: (
        slug: string
    ) => Effect.Effect<
        StatusPageView,
        unknown,
        | StatusPageProjectPort
        | StatusPageChecksPort
        | StatusPageClientsPort
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | DatabasePort
    >
    /**
     * The settings screen's preview: the SAME projection as `get`, composed from the
     * caller's stored tree and the unsaved draft. Nothing here reads project tables
     * directly; `group.tree` is the authenticated read and it decides access.
     */
    readonly preview: (
        input: StatusPagePreviewInput
    ) => Effect.Effect<
        StatusPagePreview,
        unknown,
        | ProjectReadsPort
        | StatusPageChecksPort
        | StatusPageClientsPort
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | DatabasePort
    >
    /** Validate and reserve an address before the tree save. */
    readonly validate: (
        input: StatusPageValidateInput
    ) => Effect.Effect<
        { readonly ok: true },
        unknown,
        StatusPageProjectPort | ProjectReadsPort | DatabasePort
    >
    /** Subscribe a visitor address to a published page; starts `pending`. */
    readonly subscribe: (
        slug: string,
        input: StatusPageSubscribeInput
    ) => Effect.Effect<
        { readonly subscribed: true; readonly status: 'pending' },
        unknown,
        StatusPageProjectPort | StatusPageStorePort | DatabasePort
    >
    /** Spend a confirmation token inside its window. */
    readonly confirmSubscription: (
        token: string
    ) => Effect.Effect<
        { readonly confirmed: true },
        unknown,
        StatusPageStorePort | DatabasePort
    >
    /** Stop a subscription with its unsubscribe token. */
    readonly unsubscribe: (
        token: string
    ) => Effect.Effect<
        { readonly unsubscribed: true },
        unknown,
        StatusPageStorePort | DatabasePort
    >
    /** The operator's persisted incidents for one root (tree-verified). */
    readonly listIncidents: (
        rootId: string
    ) => Effect.Effect<
        { items: StatusPageIncidentAdmin[] },
        unknown,
        ProjectReadsPort | StatusPageStorePort | DatabasePort
    >
    /** Open a persisted incident on the caller's own root. */
    readonly createIncident: (
        input: StatusPageIncidentCreateInput,
        actorUserId: string
    ) => Effect.Effect<
        StatusPageIncidentAdmin,
        unknown,
        ProjectReadsPort | StatusPageStorePort | DatabasePort
    >
    /** Append an update and notify confirmed subscribers. */
    readonly createIncidentUpdate: (
        input: StatusPageIncidentUpdateCreateInput,
        actorUserId: string
    ) => Effect.Effect<
        StatusPageIncidentUpdateViewAdmin,
        unknown,
        ProjectReadsPort | StatusPageStorePort | DatabasePort
    >
    /** Clear the public cache for the saved/unpublished address and record the audit. */
    readonly invalidate: (
        input: StatusPageInvalidateInput,
        actor: { readonly userId: string; readonly label: string }
    ) => Effect.Effect<
        {
            readonly invalidated: true
            readonly action: 'status-page.publish' | 'status-page.unpublish'
        },
        unknown,
        | ProjectReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    /** The operator view, forwarded from fleet. Hosts and errors are allowed here. */
    readonly checks: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckView,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
    /** Accept a manual sweep; the scheduler remains the normal cadence. */
    readonly refreshChecks: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckRefreshResult,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
    readonly setCheck: (
        serviceId: string,
        enabled: boolean
    ) => Effect.Effect<
        StatusCheckService,
        unknown,
        StatusPageChecksPort | StatusPageClientsPort
    >
}

/**
 * The published status page, composed from the root group's settings and the real incident
 * ledger.
 *
 * ── WHY THE COMPOSITION IS HERE ────────────────────────────────────────────
 * The page is one screen: a title, its components and what is open right now. The project
 * rows say which services exist and whether they are active; the inbox service folds the
 * notification rows into incidents. The BFF puts them together and strips every internal
 * id, because only it knows this response is anonymous.
 *
 * ── WHY A FAILED LEDGER DOES NOT FAIL THE PAGE ─────────────────────────────
 * A status page that cannot read incidents is still useful for its components, and it
 * must SAY it could not check them. `optional` records the failure and leaves the list
 * empty; the payload then answers `not-checked` instead of an invented "all clear".
 */
class StatusPageServiceImpl implements StatusPageServiceShape {
    private readonly cache = new Map<string, CachedView>()

    constructor(
        private readonly now: () => number = Date.now,
        private readonly cacheTtlMs: number = PUBLIC_VIEW_CACHE_MS,
        private readonly cacheMax: number = PUBLIC_VIEW_CACHE_MAX
    ) {}

    get(slug: string): ReturnType<StatusPageServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const key = slug.trim()
            const at = this.now()
            const cached = this.cache.get(key)
            if (cached !== undefined && at - cached.at < this.cacheTtlMs) {
                // Touch the entry so the bounded map evicts the least recently read.
                this.cache.delete(key)
                this.cache.set(key, cached)
                return cached.view
            }

            const view = yield* this.compose(slug)
            this.cache.delete(key)
            this.cache.set(key, { at, view })
            while (this.cache.size > this.cacheMax) {
                const oldest = this.cache.keys().next().value
                if (oldest === undefined) break
                this.cache.delete(oldest)
            }
            return view
        })
    }

    /**
     * The composed public answer, uncached.
     *
     * The project read is the only authenticated-shaped read left: the BFF resolves the
     * published root itself because `group.tree` needs a session. It is a bounded,
     * organization-scoped read through `StorageFailure`, and the two independent public
     * sources are read in parallel instead of serially.
     */
    private compose(slug: string) {
        return Effect.gen({ self: this }, function* () {
            const projectReads = yield* StatusPageProjectPort
            const project = yield* projectReads.read(slug)

            // C09: the canonical `status_pages` row wins when it exists. The store
            // is optional (`serviceOption`) so a deployment — or a spec — without
            // the canonical wiring keeps answering from the legacy settings path.
            const storeOption = yield* Effect.serviceOption(StatusPageStorePort)
            const canonical = Option.isNone(storeOption)
                ? null
                : yield* storeOption.value.findPublishedBySlug(slug)

            if (canonical === null && project === null) {
                return yield* new StatusPageNotFoundError({ slug })
            }

            // Components: curated rows (shown, in `sort_order`) when present,
            // else the legacy root-subtree services. Names/active flags come
            // from the legacy read when it answered; a curated component with
            // no live service row renders under its display name or "Service".
            const legacyById = new Map(
                (project?.services ?? []).map((service) => [
                    service.id,
                    service,
                ])
            )
            let services: readonly StatusPageComponentView[]
            let title: string
            let message: string
            let settingsUpdatedAt: Date | null
            let pageId: string | null
            if (canonical !== null) {
                if (canonical.page.title !== '') {
                    title = canonical.page.title
                } else if (project?.settings.title) {
                    title = project.settings.title
                } else {
                    title = 'Status'
                }
                message = canonical.page.message
                settingsUpdatedAt = canonical.page.updatedAt
                pageId = canonical.page.id
                if (canonical.components.length > 0) {
                    services = canonical.components
                        .filter((component) => component.isShown)
                        .map((component) => {
                            const live = legacyById.get(component.serviceId)
                            return {
                                id: component.serviceId,
                                name:
                                    component.displayName ??
                                    live?.name ??
                                    'Service',
                                active: live?.active ?? true,
                            }
                        })
                } else {
                    services = project?.services ?? []
                }
            } else {
                // `project` is non-null here (checked above).
                title = project?.settings.title ?? 'Status'
                message = project?.settings.message ?? ''
                settingsUpdatedAt = project?.settingsUpdatedAt ?? null
                pageId = null
                services = project?.services ?? []
            }

            // Persisted incidents of the canonical page, beside the inbox ledger.
            let persisted: StatusPagePersistedIncident[] = []
            if (Option.isSome(storeOption)) {
                const store = storeOption.value
                const resolvedPageId =
                    pageId ??
                    (project?.rootGroupId !== undefined
                        ? ((yield* store.findByRootGroupId(project.rootGroupId))
                              ?.id ?? null)
                        : null)
                if (resolvedPageId !== null) {
                    const openIncidents = yield* optional(
                        [],
                        'incidents',
                        store.listOpenIncidents(resolvedPageId)
                    )
                    if (openIncidents !== null) {
                        const updates = yield* optional(
                            [],
                            'incidents',
                            store.listIncidentUpdates(resolvedPageId)
                        )
                        persisted = openIncidents.map((incident) =>
                            toPersistedIncident(
                                incident,
                                (updates ?? []).filter(
                                    (update) =>
                                        update.incidentId === incident.id ||
                                        update.incidentKey ===
                                            incident.incidentKey
                                )
                            )
                        )
                    }
                }
            }

            const incidents = yield* IncidentService
            const checksPort = yield* StatusPageChecksPort
            const sections: Section[] = []
            const [open, checkView] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'incidents',
                        incidents.list({
                            state: 'open',
                            // An incident stays on the public page until it is closed, however old.
                            since: '1970-01-01T00:00:00.000Z',
                            // The page publishes its own services: an incident of any OTHER
                            // tenant service is not this page's to disclose.
                            serviceIds: services.map((service) => service.id),
                            limit: OPEN_INCIDENT_LIMIT,
                            offset: 0,
                        })
                    ),
                    // The check read can fail independently of the ledger. The page then
                    // says "checks were not read" and every component is `not-checked`; it
                    // never promotes a component to operational on missing evidence.
                    optional(
                        sections,
                        'checks',
                        checksPort.publicView(
                            services.map((service) => service.id)
                        )
                    ),
                ] as const,
                { concurrency: 2 }
            )

            return composeStatusPageView({
                title,
                message,
                settingsUpdatedAt,
                services,
                incidents: open?.items ?? [],
                persistedIncidents: persisted,
                openTotal: open?.meta.total ?? null,
                checks: checkView?.services ?? [],
                checksGeneratedAt: checkView?.generatedAt ?? null,
                checksUnread: checkView === null,
                notChecked: failedSources(sections, [
                    'incidents',
                    'checks',
                ] as const),
            })
        })
    }

    preview(
        input: StatusPagePreviewInput
    ): ReturnType<StatusPageServiceShape['preview']> {
        return Effect.gen(function* () {
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            const root = rootOf(tree.groups, input.rootId)
            if (root === undefined) {
                return yield* new StatusPageRootNotFoundError({
                    rootId: input.rootId ?? null,
                })
            }

            const stored = storedSettingsOf(tree, root.id)
            const excluded = reservedSubtree(tree.groups)
            // C09: the preview shows the root's own subtree, like the public page —
            // never every service the caller's tree happens to carry.
            const rootSubtree = subtreeOfRoots(tree.groups, [root.id])
            const services: StatusPageComponentView[] = tree.services
                .filter(
                    (service) =>
                        service.groupId !== null &&
                        rootSubtree.has(service.groupId) &&
                        !excluded.has(service.groupId)
                )
                .map((service) => ({
                    id: service.id,
                    name: service.name,
                    // The lifecycle flag is joined from the checks read below; a
                    // missing row leaves the component `not-checked`, never paused.
                    active: true,
                }))
            const serviceIds = services.map((service) => service.id)

            const incidents = yield* IncidentService
            const checksPort = yield* StatusPageChecksPort
            const sections: Section[] = []
            const [open, checkView] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'incidents',
                        incidents.list({
                            state: 'open',
                            since: '1970-01-01T00:00:00.000Z',
                            serviceIds,
                            limit: OPEN_INCIDENT_LIMIT,
                            offset: 0,
                        })
                    ),
                    // An unpublished tree can still be empty. Forwarding `{}` would ask
                    // fleet for EVERY enabled check on the platform, so an empty page
                    // answers "no check" without a fan-out.
                    serviceIds.length === 0
                        ? Effect.succeed(null)
                        : optional(
                              sections,
                              'checks',
                              checksPort.list(serviceIds)
                          ),
                ] as const,
                { concurrency: 2 }
            )

            const activeById = new Map(
                (checkView?.services ?? []).map((check) => [
                    check.serviceId,
                    check.serviceActive,
                ])
            )
            const withLifecycle = services.map((service) => ({
                ...service,
                active: activeById.get(service.id) ?? true,
            }))

            const draft = input.draft
            const storedTitle = stored.title === '' ? '' : stored.title
            const title =
                draft === undefined
                    ? storedTitle === ''
                        ? root.name || 'Status'
                        : storedTitle
                    : draft.title.trim() === ''
                      ? root.name || 'Status'
                      : draft.title.trim()
            const message =
                draft === undefined ? stored.message : draft.message.trim()
            const enabled = draft === undefined ? stored.enabled : draft.enabled
            const slug = draft === undefined ? stored.slug : draft.slug.trim()
            const dirty =
                draft !== undefined &&
                (draft.enabled !== stored.enabled ||
                    draft.slug.trim() !== stored.slug ||
                    (draft.title.trim() === '' ? '' : draft.title.trim()) !==
                        storedTitle ||
                    draft.message.trim() !== stored.message)

            return {
                enabled,
                slug,
                dirty,
                view: composeStatusPageView({
                    title,
                    message,
                    settingsUpdatedAt: null,
                    services: withLifecycle,
                    incidents: open?.items ?? [],
                    openTotal: open?.meta.total ?? null,
                    checks: checkView?.services ?? [],
                    checksGeneratedAt: checkView?.generatedAt ?? null,
                    checksUnread: serviceIds.length > 0 && checkView === null,
                    notChecked: failedSources(sections, [
                        'incidents',
                        'checks',
                    ] as const),
                }),
            }
        })
    }

    validate(
        input: StatusPageValidateInput
    ): ReturnType<StatusPageServiceShape['validate']> {
        return Effect.gen(function* () {
            // C09: the caller must prove the root is in their own tree, exactly
            // like `preview`/`invalidate`. Without this step any authenticated
            // user could probe whether an arbitrary slug is already published
            // (a cross-tenant existence oracle) by naming someone else's root.
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            if (rootOf(tree.groups, input.rootId) === undefined) {
                return yield* new StatusPageRootNotFoundError({
                    rootId: input.rootId,
                })
            }

            // An unpublished draft reserves nothing: the address only matters when a
            // visitor could reach it. The format is still checked so a bad value cannot
            // be stored for a later publish to trip over.
            const problem = statusPageSlugProblem(input.slug)
            if (problem !== null) {
                return yield* new StatusPageSlugInvalidError({
                    reason: problem,
                })
            }
            if (!input.enabled) return { ok: true as const }

            const project = yield* StatusPageProjectPort
            const taken = yield* project.slugTaken(
                input.slug.trim(),
                input.rootId
            )
            if (taken) {
                return yield* new StatusPageSlugTakenError({
                    slug: input.slug.trim(),
                })
            }

            // The canonical table reserves the same address per tenant.
            const storeOption = yield* Effect.serviceOption(StatusPageStorePort)
            if (Option.isSome(storeOption)) {
                const claimed = yield* storeOption.value.findPublishedBySlug(
                    input.slug.trim()
                )
                if (
                    claimed !== null &&
                    claimed.page.rootGroupId !== input.rootId
                ) {
                    return yield* new StatusPageSlugTakenError({
                        slug: input.slug.trim(),
                    })
                }
            }
            return { ok: true as const }
        })
    }

    invalidate(
        input: StatusPageInvalidateInput,
        actor: { readonly userId: string; readonly label: string }
    ): ReturnType<StatusPageServiceShape['invalidate']> {
        return Effect.gen({ self: this }, function* () {
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            const root = tree.groups.find(
                (group) => group.id === input.rootId && group.parentId === null
            )
            if (root === undefined) {
                return yield* new StatusPageRootNotFoundError({
                    rootId: input.rootId,
                })
            }

            // C09: the stored settings are the truth. The input's slug/enabled are
            // the panel's claim about what it just saved; trusting them let a
            // caller audit a "publish" that never happened and clear a cache
            // entry belonging to a different slug. Only the previous slug (a
            // pure cache key, harmless to clear) still comes from the input.
            const stored = storedSettingsOf(tree, root.id)
            this.forget(stored.slug)
            this.forget(input.slug)
            if (input.previousSlug !== undefined) {
                this.forget(input.previousSlug)
            }

            const action = stored.enabled
                ? ('status-page.publish' as const)
                : ('status-page.unpublish' as const)
            const audit = yield* PlatformAuditService
            // A failed audit must never fail a publish that the tree write already
            // committed: `recordQuietly` writes a log line instead of throwing.
            yield* audit.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action,
                resourceType: 'status_page',
                resourceId: input.rootId,
                summary:
                    action === 'status-page.publish'
                        ? `Published the status page at /status/${stored.slug}`
                        : 'Unpublished the status page',
                metadata: {
                    method: 'POST',
                    path: '/status-page/invalidate',
                    status: 200,
                },
            })

            return { invalidated: true as const, action }
        })
    }

    /** The canonical page behind a public slug, or the typed 404. */
    private resolvePublishedPage(
        slug: string
    ): Effect.Effect<
        ResolvedPage | null,
        unknown,
        StatusPageStorePort | StatusPageProjectPort | DatabasePort
    > {
        return Effect.gen(function* () {
            const store = yield* StatusPageStorePort
            const canonical = yield* store.findPublishedBySlug(slug)
            if (canonical !== null) return canonical.page
            const projectReads = yield* StatusPageProjectPort
            const project = yield* projectReads.read(slug)
            if (project?.rootGroupId === undefined) {
                return null
            }
            return yield* store.findByRootGroupId(project.rootGroupId)
        })
    }

    /** Prove `rootId` is a root in the caller's tree; answer the root row. */
    private requireRoot(rootId: string): Effect.Effect<
        {
            readonly tree: GroupTreeView
            readonly root: GroupTreeView['groups'][number]
        },
        unknown,
        ProjectReadsPort
    > {
        return Effect.gen(function* () {
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            const root = rootOf(tree.groups, rootId)
            if (root === undefined) {
                return yield* new StatusPageRootNotFoundError({ rootId })
            }
            return { tree, root }
        })
    }

    /** The page an operator write lands on (created as a draft when absent). */
    private requirePageForRoot(
        rootId: string
    ): Effect.Effect<
        ResolvedPage,
        unknown,
        ProjectReadsPort | StatusPageStorePort | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const { tree, root } = yield* this.requireRoot(rootId)
            const store = yield* StatusPageStorePort
            const existing = yield* store.findByRootGroupId(root.id)
            if (existing !== null) return existing
            const stored = storedSettingsOf(tree, root.id)
            return yield* store.ensurePageForRoot({
                organizationId: currentOrganizationId(),
                rootGroupId: root.id,
                slug: stored.slug === '' ? 'status' : stored.slug,
                title: stored.title === '' ? root.name : stored.title,
                message: stored.message,
            })
        })
    }

    subscribe(
        slug: string,
        input: StatusPageSubscribeInput
    ): ReturnType<StatusPageServiceShape['subscribe']> {
        return Effect.gen({ self: this }, function* () {
            const address = input.address.trim()
            if (input.channel === 'email') {
                if (!SUBSCRIBER_EMAIL.test(address)) {
                    return yield* new StatusPageSubscriptionAddressError({
                        reason: 'Enter a valid email address.',
                    })
                }
            } else {
                let parsed: URL | null
                try {
                    parsed = new URL(address)
                } catch {
                    parsed = null
                }
                if (
                    parsed?.protocol !== 'https:' ||
                    parsed.username !== '' ||
                    parsed.password !== ''
                ) {
                    return yield* new StatusPageSubscriptionAddressError({
                        reason: 'Enter an https webhook URL without credentials.',
                    })
                }
            }

            const page: ResolvedPage | null =
                yield* this.resolvePublishedPage(slug)
            if (page === null) {
                return yield* new StatusPageNotFoundError({ slug })
            }

            const adminOption = yield* Effect.serviceOption(
                StatusPageAdminStorePort
            )
            if (Option.isSome(adminOption)) {
                const addressHash = subscriberAddressHash(
                    input.channel,
                    address
                )
                const suppression = yield* adminOption.value.findSuppression(
                    page.id,
                    input.channel,
                    addressHash
                )
                if (suppression !== null) {
                    return yield* new StatusPageAdminSubscriberSuppressedError({
                        addressHash,
                        reason: suppression.reason,
                        action: 'subscribe',
                        manualPath: STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH,
                    })
                }
            }

            const store = yield* StatusPageStorePort
            const confirmToken = generateSubscriptionToken()
            const unsubscribeToken = generateSubscriptionToken()
            const subscriber = yield* store.createSubscriber({
                statusPageId: page.id,
                channel: input.channel,
                address,
                confirmTokenHash: hashSubscriptionToken(confirmToken),
                unsubscribeTokenHash: hashSubscriptionToken(unsubscribeToken),
                confirmExpiresAt: new Date(
                    Date.now() + SUBSCRIPTION_CONFIRM_TTL_MS
                ),
            })

            // Best-effort confirmation delivery, recorded either way. A failed
            // send never un-subscribes the row — it stays pending and visible.
            const confirmUrl = `/status/subscriptions/confirm?token=${confirmToken}`
            const unsubscribeUrl = `/status/subscriptions/unsubscribe?token=${unsubscribeToken}`
            if (input.channel === 'email') {
                const emailOption =
                    yield* Effect.serviceOption(StatusPageEmailPort)
                const outcome = Option.isNone(emailOption)
                    ? { delivered: false, error: 'email delivery is not wired' }
                    : yield* emailOption.value
                          .send({
                              to: address,
                              subject: `Confirm your ${page.title || 'status page'} subscription`,
                              text: `Confirm your subscription:\n${confirmUrl}\nThis link expires soon. Ignore this message if you did not subscribe.\nUnsubscribe anytime:\n${unsubscribeUrl}`,
                          })
                          .pipe(
                              Effect.as({ delivered: true, error: null }),
                              Effect.catch((error) =>
                                  Effect.succeed({
                                      delivered: false,
                                      error:
                                          error instanceof Error
                                              ? error.message
                                              : 'email delivery failed',
                                  })
                              )
                          )
                yield* store.recordDelivery({
                    subscriberId: subscriber.id,
                    incidentUpdateId: null,
                    attempt: 1,
                    responseStatus: null,
                    error: outcome.error,
                    deliveredAt: outcome.delivered ? new Date() : null,
                })
            } else {
                const webhookOption = yield* Effect.serviceOption(
                    StatusPageWebhookPort
                )
                if (Option.isSome(webhookOption)) {
                    const outcome = yield* webhookOption.value.deliver({
                        url: address,
                        body: JSON.stringify({
                            type: 'status-page.confirmation',
                            page: page.title,
                            confirmUrl,
                        }),
                    })
                    yield* store.recordDelivery({
                        subscriberId: subscriber.id,
                        incidentUpdateId: null,
                        attempt: 1,
                        responseStatus: outcome.responseStatus,
                        error: outcome.error,
                        deliveredAt: outcome.delivered ? new Date() : null,
                    })
                }
            }

            return { subscribed: true as const, status: 'pending' as const }
        })
    }

    confirmSubscription(
        token: string
    ): ReturnType<StatusPageServiceShape['confirmSubscription']> {
        return Effect.gen(function* () {
            const store = yield* StatusPageStorePort
            const presentedHash = hashSubscriptionToken(token.trim())
            const subscriber =
                yield* store.findSubscriberByConfirmHash(presentedHash)
            // One refusal for unknown, spent and lapsed alike: no oracle.
            if (
                subscriber === null ||
                !tokenMatchesHash(token.trim(), subscriber.confirmTokenHash) ||
                subscriber.status !== 'pending' ||
                subscriber.confirmExpiresAt.getTime() <= Date.now()
            ) {
                return yield* new StatusPageSubscriptionTokenError({
                    reason: 'invalid-or-expired',
                })
            }
            const adminOption = yield* Effect.serviceOption(
                StatusPageAdminStorePort
            )
            if (Option.isSome(adminOption)) {
                const suppression = yield* adminOption.value.findSuppression(
                    subscriber.statusPageId,
                    subscriber.channel,
                    subscriberAddressHash(
                        subscriber.channel,
                        subscriber.address
                    )
                )
                if (suppression !== null) {
                    return yield* new StatusPageSubscriptionTokenError({
                        reason: 'suppressed',
                    })
                }
            }
            yield* store.setSubscriberStatus(subscriber.id, {
                status: 'confirmed',
                confirmedAt: new Date(),
            })
            return { confirmed: true as const }
        })
    }

    unsubscribe(
        token: string
    ): ReturnType<StatusPageServiceShape['unsubscribe']> {
        return Effect.gen(function* () {
            const store = yield* StatusPageStorePort
            const presentedHash = hashSubscriptionToken(token.trim())
            const subscriber =
                yield* store.findSubscriberByUnsubscribeHash(presentedHash)
            if (
                subscriber === null ||
                !tokenMatchesHash(token.trim(), subscriber.unsubscribeTokenHash)
            ) {
                return yield* new StatusPageSubscriptionTokenError({
                    reason: 'invalid',
                })
            }
            if (subscriber.status !== 'unsubscribed') {
                yield* store.setSubscriberStatus(subscriber.id, {
                    status: 'unsubscribed',
                    unsubscribedAt: new Date(),
                })
            }
            return { unsubscribed: true as const }
        })
    }

    listIncidents(
        rootId: string
    ): ReturnType<StatusPageServiceShape['listIncidents']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireRoot(rootId)
            const store = yield* StatusPageStorePort
            const page = yield* store.findByRootGroupId(rootId)
            if (page === null) return { items: [] }
            const incidents = yield* store.listIncidents(page.id)
            return {
                items: incidents.map((incident) =>
                    toAdminIncident(incident, incident.updates)
                ),
            }
        })
    }

    createIncident(
        input: StatusPageIncidentCreateInput,
        _actorUserId: string
    ): ReturnType<StatusPageServiceShape['createIncident']> {
        return Effect.gen({ self: this }, function* () {
            const page = yield* this.requirePageForRoot(input.rootId)
            const store = yield* StatusPageStorePort
            const incident = yield* store.createIncident({
                statusPageId: page.id,
                incidentKey: `manual:${randomUUID()}`,
                title: input.title.trim(),
                status: input.status,
                severity: input.severity,
            })
            this.forget(page.slug)
            return toAdminIncident(incident, [])
        })
    }

    createIncidentUpdate(
        input: StatusPageIncidentUpdateCreateInput,
        actorUserId: string
    ): ReturnType<StatusPageServiceShape['createIncidentUpdate']> {
        return Effect.gen({ self: this }, function* () {
            const page = yield* this.requirePageForRoot(input.rootId)
            const store = yield* StatusPageStorePort

            let incident: StatusPageIncidentRecord | null = null
            if (input.incidentId !== undefined) {
                const byId = yield* store.findIncidentById(input.incidentId)
                if (byId !== null && byId.statusPageId === page.id) {
                    incident = byId
                }
            }
            if (incident === null && input.incidentKey !== undefined) {
                incident = yield* store.findIncidentByKey(
                    page.id,
                    input.incidentKey
                )
            }
            if (incident === null) {
                return yield* new StatusPageIncidentNotFoundError({
                    incidentId: input.incidentId ?? null,
                })
            }

            const update = yield* store.addIncidentUpdate({
                statusPageId: page.id,
                incidentId: incident.id,
                incidentKey: incident.incidentKey,
                kind: input.kind,
                body: input.body.trim(),
                authorUserId: actorUserId,
            })
            this.forget(page.slug)

            // Notify confirmed subscribers. Every attempt is a delivery row;
            // a failed attempt never fails the publish that precedes it.
            const subscribers = yield* store.listConfirmedSubscribers(page.id)
            const emailOption = yield* Effect.serviceOption(StatusPageEmailPort)
            const webhookOption = yield* Effect.serviceOption(
                StatusPageWebhookPort
            )
            const adminOption = yield* Effect.serviceOption(
                StatusPageAdminStorePort
            )
            for (const subscriber of subscribers) {
                if (Option.isSome(adminOption)) {
                    const suppression =
                        yield* adminOption.value.findSuppression(
                            subscriber.statusPageId,
                            subscriber.channel,
                            subscriberAddressHash(
                                subscriber.channel,
                                subscriber.address
                            )
                        )
                    if (suppression !== null) continue
                }
                const attempt =
                    (yield* store.countDeliveries(subscriber.id, update.id)) + 1
                const body = JSON.stringify({
                    type: 'status-page.incident-update',
                    incident: incident.title,
                    kind: update.kind,
                    body: update.body,
                    at: update.createdAt.toISOString(),
                })
                let outcome: {
                    delivered: boolean
                    responseStatus: number | null
                    error: string | null
                }
                if (subscriber.channel === 'email') {
                    outcome = Option.isNone(emailOption)
                        ? {
                              delivered: false,
                              responseStatus: null,
                              error: 'email delivery is not wired',
                          }
                        : yield* emailOption.value
                              .send({
                                  to: subscriber.address,
                                  subject: incident.title,
                                  text: `${incident.title}\n${update.body}`,
                              })
                              .pipe(
                                  Effect.as({
                                      delivered: true,
                                      responseStatus: null,
                                      error: null,
                                  }),
                                  Effect.catch((error) =>
                                      Effect.succeed({
                                          delivered: false,
                                          responseStatus: null,
                                          error:
                                              error instanceof Error
                                                  ? error.message
                                                  : 'email delivery failed',
                                      })
                                  )
                              )
                } else {
                    outcome = Option.isNone(webhookOption)
                        ? {
                              delivered: false,
                              responseStatus: null,
                              error: 'webhook delivery is not wired',
                          }
                        : yield* webhookOption.value.deliver({
                              url: subscriber.address,
                              body,
                          })
                }
                yield* store.recordDelivery({
                    subscriberId: subscriber.id,
                    incidentUpdateId: update.id,
                    attempt,
                    responseStatus: outcome.responseStatus,
                    error: outcome.error,
                    deliveredAt: outcome.delivered ? new Date() : null,
                })
            }

            return toAdminUpdate(update)
        })
    }

    checks(
        serviceIds?: readonly string[]
    ): ReturnType<StatusPageServiceShape['checks']> {
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.list(serviceIds ?? [])
        })
    }

    refreshChecks(
        serviceIds?: readonly string[]
    ): ReturnType<StatusPageServiceShape['refreshChecks']> {
        // No cached read is invalidated here: the fleet job owns the sweep, and a later
        // checks read sees the stored samples. The token is the whole answer.
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.refresh(serviceIds)
        })
    }

    setCheck(
        serviceId: string,
        enabled: boolean
    ): ReturnType<StatusPageServiceShape['setCheck']> {
        return Effect.gen(function* () {
            const checks = yield* StatusPageChecksPort
            return yield* checks.setEnabled(serviceId, enabled)
        })
    }

    /** Drop one address's cached answer so a publish/unpublish is visible immediately. */
    private forget(slug: string): void {
        const key = slug.trim()
        if (key !== '') this.cache.delete(key)
    }
}

export class StatusPageService extends Context.Service<
    StatusPageService,
    StatusPageServiceShape
>()('bff/StatusPageService') {
    static readonly live = StatusPageServiceImpl
}
