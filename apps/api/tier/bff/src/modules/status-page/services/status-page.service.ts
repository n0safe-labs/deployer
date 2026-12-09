import { Context, Effect } from 'effect'

import type {
    StatusPageInvalidateInput,
    StatusPagePreview,
    StatusPagePreviewInput,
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

import { ProjectReadsPort } from '@/clients/service-clients.ports'

import { failedSources } from '../../inbox/inbox-items'
import { IncidentService } from '../../inbox/services/incident.service'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import {
    StatusPageNotFoundError,
    StatusPageRootNotFoundError,
    StatusPageSlugInvalidError,
    StatusPageSlugTakenError,
} from '../status-page.errors'
import { composeStatusPageView } from '../status-page.model'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageProjectPort,
    type StatusPageComponentView,
} from '../status-page.port'

import type { AttentionClientsPort } from '../../attention/attention.ports'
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
        StatusPageProjectPort | DatabasePort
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
        return Effect.gen(function* () {
            const projectReads = yield* StatusPageProjectPort
            const project = yield* projectReads.read(slug)
            if (project === null) {
                return yield* new StatusPageNotFoundError({ slug })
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
                            serviceIds: project.services.map(
                                (service) => service.id
                            ),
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
                            project.services.map((service) => service.id)
                        )
                    ),
                ] as const,
                { concurrency: 2 }
            )

            return composeStatusPageView({
                title: project.settings.title,
                message: project.settings.message,
                settingsUpdatedAt: project.settingsUpdatedAt,
                services: project.services,
                incidents: open?.items ?? [],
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
            const services: StatusPageComponentView[] = tree.services
                .filter(
                    (service) =>
                        service.groupId !== null &&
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

            this.forget(input.slug)
            if (input.previousSlug !== undefined) {
                this.forget(input.previousSlug)
            }

            const action = input.enabled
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
                        ? `Published the status page at /status/${input.slug.trim()}`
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
