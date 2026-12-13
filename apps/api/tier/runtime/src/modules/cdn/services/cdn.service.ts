import { Context, Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import type {
    CdnCacheRule,
    CdnConfigurationRow,
    CdnProvider,
    CdnPurgeKind,
    CdnPurgeOutcome,
    CdnPurgeReasonCode,
    CdnPurgeRow,
} from '@deployer/schema/global/runtime/cdn'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { selectLiveIngressDocuments } from '@deployer/shared/core/modules/traefik/services/published-ingress/published-ingress'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { CdnPurgeProviderPort, type CdnProviderOutcome } from '../cdn.provider'
import {
    CDN_READ_ROLES,
    CDN_WRITE_ROLES,
    purgeOutcomeOf,
    publishedHostsOf,
    validateCacheRules,
    validatePurgeTargets,
} from '../cdn.rules'
import {
    CdnRepository,
    type CdnRepositoryRequirements,
    type CdnConfigurationUpdateInput,
} from '../repositories/cdn.repository'

/**
 * CDN configuration and the purge path.
 *
 * The configuration is declarative until a provider actually accepts a purge.
 * This service resolves the published-host fact READ-ONLY from the ingress
 * dataplane, refuses a purge before the call when the target cannot be honest,
 * and records every attempt in `cdn_purges`.
 */

export type CdnConfigurationView = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly host: string
    readonly provider: CdnProvider
    readonly defaultTtlSeconds: number
    readonly cacheRules: CdnCacheRule[]
    readonly enabled: boolean
    readonly hostPublished: boolean
    readonly rowVersion: number
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type CdnPurgeView = {
    readonly id: string
    readonly configId: string
    readonly kind: CdnPurgeKind
    readonly targets: string[]
    readonly outcome: CdnPurgeOutcome
    readonly reasonCode: CdnPurgeReasonCode | null
    readonly detail: Record<string, unknown>
    readonly actor: string | null
    readonly createdAt: string
}

export type CdnPurgeResultView = {
    readonly outcome: CdnPurgeOutcome
    readonly reasonCode: CdnPurgeReasonCode | null
    readonly detail: Record<string, unknown>
    readonly purgeId: string
    readonly purge: CdnPurgeView
}

export type CdnHostStatusView = {
    readonly host: string
    readonly published: boolean
    readonly configurationId: string | null
}

export type CdnStatusView = {
    readonly providerConfigured: boolean
    readonly provider: CdnProvider
    readonly hosts: CdnHostStatusView[]
    readonly publishedHostsKnown: boolean
    readonly generatedAt: string
}

export type CdnConfigurationCreateBody = {
    readonly projectId?: string | null
    readonly host: string
    readonly provider?: CdnProvider
    readonly defaultTtlSeconds?: number
    readonly cacheRules?: readonly CdnCacheRule[]
    readonly enabled?: boolean
}

export type CdnConfigurationUpdateBody = {
    readonly provider?: CdnProvider
    readonly defaultTtlSeconds?: number
    readonly cacheRules?: readonly CdnCacheRule[]
    readonly enabled?: boolean
    readonly expectedRowVersion: number
}

type Requirements =
    | CdnRepository
    | CdnRepositoryRequirements
    | CdnPurgeProviderPort
    | ProjectAccessService
    | ProjectAccessRepository

type PublishedFacts = {
    readonly known: boolean
    readonly hosts: ReadonlySet<string>
}

function toConfigurationView(
    row: CdnConfigurationRow,
    published: ReadonlySet<string>
): CdnConfigurationView {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        host: row.host,
        provider: row.provider as CdnProvider,
        defaultTtlSeconds: row.defaultTtlSeconds,
        cacheRules: row.cacheRules,
        enabled: row.enabled,
        hostPublished: published.has(row.host),
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toPurgeView(row: CdnPurgeRow): CdnPurgeView {
    return {
        id: row.id,
        configId: row.configId,
        kind: row.kind as CdnPurgeKind,
        targets: row.targets,
        outcome: row.outcome as CdnPurgeOutcome,
        reasonCode: row.reasonCode as CdnPurgeReasonCode | null,
        detail: row.detail,
        actor: row.actor,
        createdAt: row.createdAt.toISOString(),
    }
}

export type CdnServiceShape = {
    readonly list: (input: {
        readonly projectId?: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<CdnConfigurationView[], unknown, Requirements>
    readonly get: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<CdnConfigurationView, unknown, Requirements>
    readonly create: (input: {
        readonly body: CdnConfigurationCreateBody
        readonly requesterId: string
    }) => Effect.Effect<CdnConfigurationView, unknown, Requirements>
    readonly update: (input: {
        readonly id: string
        readonly body: CdnConfigurationUpdateBody
        readonly requesterId: string
    }) => Effect.Effect<CdnConfigurationView, unknown, Requirements>
    readonly remove: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<void, unknown, Requirements>
    readonly purge: (input: {
        readonly id: string
        readonly kind: CdnPurgeKind
        readonly targets: readonly string[]
        readonly requesterId: string
    }) => Effect.Effect<CdnPurgeResultView, unknown, Requirements>
    readonly purges: (input: {
        readonly id: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<CdnPurgeView[], unknown, Requirements>
    readonly status: (input: {
        readonly requesterId: string
    }) => Effect.Effect<CdnStatusView, unknown, Requirements>
}

export class CdnService extends Context.Service<CdnService, CdnServiceShape>()(
    'runtime/CdnService'
) {
    static readonly live = class CdnServiceImpl implements CdnServiceShape {
        private assertAccess(
            row: CdnConfigurationRow,
            requesterId: string,
            roles: readonly ProjectRole[]
        ): Effect.Effect<
            void,
            unknown,
            ProjectAccessService | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                // An organization-wide configuration has no project to delegate;
                // the controller's platform-role gate is its authority.
                if (row.projectId === null) return
                const access = yield* ProjectAccessService
                yield* access.assertProjectAccess(
                    row.projectId,
                    requesterId,
                    roles
                )
            })
        }

        private loadForRead(
            id: string,
            requesterId: string
        ): Effect.Effect<
            CdnConfigurationRow,
            unknown,
            | CdnRepository
            | CdnRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* CdnRepository
                const row = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `CDN configuration '${id}' not found`,
                    })
                }
                yield* this.assertAccess(row, requesterId, CDN_READ_ROLES)
                return row
            })
        }

        private loadForWrite(
            id: string,
            requesterId: string
        ): Effect.Effect<
            CdnConfigurationRow,
            unknown,
            | CdnRepository
            | CdnRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* CdnRepository
                const row = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `CDN configuration '${id}' not found`,
                    })
                }
                yield* this.assertAccess(row, requesterId, CDN_WRITE_ROLES)
                return row
            })
        }

        /**
         * The ingress ledger is a read-only fact. If it cannot be read, say so:
         * a host is never reported unpublished on the strength of a failed query,
         * and a purge refuses rather than guessing.
         */
        private publishedFacts(): Effect.Effect<
            PublishedFacts,
            never,
            CdnRepository | CdnRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* CdnRepository
                const documents = yield* repository
                    .activeIngressDocuments()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (documents === null) {
                    return { known: false, hosts: new Set<string>() }
                }
                // The ingress serves the LIVE selection, not every stored lane:
                // a shadowed staging publication must not make a host look live.
                const live = selectLiveIngressDocuments(documents)
                return {
                    known: true,
                    hosts: new Set(
                        publishedHostsOf(live.map((row) => row.document))
                    ),
                }
            })
        }

        private recordPurge(input: {
            readonly row: CdnConfigurationRow
            readonly kind: CdnPurgeKind
            readonly targets: readonly string[]
            readonly provider: CdnProviderOutcome
            readonly actor: string
        }): Effect.Effect<
            CdnPurgeResultView,
            unknown,
            CdnRepository | CdnRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const mapped = purgeOutcomeOf(input.provider)
                const repository = yield* CdnRepository
                const purge = yield* repository
                    .createPurge({
                        configId: input.row.id,
                        kind: input.kind,
                        targets: input.targets,
                        outcome: mapped.outcome,
                        reasonCode: mapped.reasonCode,
                        detail: input.provider.detail,
                        actor: input.actor,
                    })
                    .pipe(Effect.orDie)
                return {
                    outcome: mapped.outcome,
                    reasonCode: mapped.reasonCode,
                    detail: input.provider.detail,
                    purgeId: purge.id,
                    purge: toPurgeView(purge),
                }
            })
        }

        private refusal(
            reason: string
        ): CdnProviderOutcome & { readonly status: 'refused' } {
            return {
                status: 'refused',
                reasonCode: 'not_configured',
                detail: { reason },
            }
        }

        list(
            input: Parameters<CdnServiceShape['list']>[0]
        ): ReturnType<CdnServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* CdnRepository
                const organizationId = currentOrganizationId()
                if (input.projectId !== undefined) {
                    const project = yield* repository
                        .findProjectScope(input.projectId)
                        .pipe(Effect.orDie)
                    if (project?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Project '${input.projectId}' not found`,
                        })
                    }
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        input.projectId,
                        input.requesterId,
                        CDN_READ_ROLES
                    )
                }
                const rows = yield* repository
                    .list({
                        organizationId,
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        limit: input.limit,
                    })
                    .pipe(Effect.orDie)
                const facts = yield* this.publishedFacts()
                return rows.map((row) => toConfigurationView(row, facts.hosts))
            })
        }

        get(
            input: Parameters<CdnServiceShape['get']>[0]
        ): ReturnType<CdnServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForRead(input.id, input.requesterId)
                const facts = yield* this.publishedFacts()
                return toConfigurationView(row, facts.hosts)
            })
        }

        create(
            input: Parameters<CdnServiceShape['create']>[0]
        ): ReturnType<CdnServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* CdnRepository
                const organizationId = currentOrganizationId()
                const body = input.body
                const projectId = body.projectId ?? null
                if (projectId !== null) {
                    const project = yield* repository
                        .findProjectScope(projectId)
                        .pipe(Effect.orDie)
                    if (project?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Project '${projectId}' not found`,
                        })
                    }
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        projectId,
                        input.requesterId,
                        CDN_WRITE_ROLES
                    )
                }
                const rules = validateCacheRules(body.cacheRules ?? [])
                if (!rules.ok) {
                    return yield* new RuntimeInvalid({ reason: rules.reason })
                }
                const host = body.host.toLowerCase()
                const existing = yield* repository
                    .findByHost(organizationId, host)
                    .pipe(Effect.orDie)
                if (existing !== null) {
                    return yield* new RuntimeConflict({
                        reason: `Host '${host}' already has a CDN configuration`,
                    })
                }
                const row = yield* repository
                    .create({
                        organizationId,
                        projectId,
                        host,
                        provider: body.provider ?? 'none',
                        defaultTtlSeconds: body.defaultTtlSeconds ?? 3600,
                        cacheRules: rules.rules,
                        enabled: body.enabled ?? true,
                        createdBy: input.requesterId,
                    })
                    .pipe(Effect.orDie)
                const facts = yield* this.publishedFacts()
                return toConfigurationView(row, facts.hosts)
            })
        }

        update(
            input: Parameters<CdnServiceShape['update']>[0]
        ): ReturnType<CdnServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForWrite(input.id, input.requesterId)
                const body = input.body
                const rules =
                    body.cacheRules === undefined
                        ? undefined
                        : validateCacheRules(body.cacheRules)
                if (rules !== undefined && !rules.ok) {
                    return yield* new RuntimeInvalid({ reason: rules.reason })
                }
                const patch: CdnConfigurationUpdateInput = {
                    ...(body.provider === undefined
                        ? {}
                        : { provider: body.provider }),
                    ...(body.defaultTtlSeconds === undefined
                        ? {}
                        : { defaultTtlSeconds: body.defaultTtlSeconds }),
                    ...(rules === undefined ? {} : { cacheRules: rules.rules }),
                    ...(body.enabled === undefined
                        ? {}
                        : { enabled: body.enabled }),
                    updatedBy: input.requesterId,
                }
                const repository = yield* CdnRepository
                const updated = yield* repository
                    .update(input.id, body.expectedRowVersion, patch)
                    .pipe(Effect.orDie)
                if (updated === null) {
                    return yield* new RuntimeConflict({
                        reason: 'The CDN configuration changed since it was read; reload it and retry',
                    })
                }
                const facts = yield* this.publishedFacts()
                return toConfigurationView(updated, facts.hosts)
            })
        }

        remove(
            input: Parameters<CdnServiceShape['remove']>[0]
        ): ReturnType<CdnServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForWrite(input.id, input.requesterId)
                const repository = yield* CdnRepository
                yield* repository
                    .remove(input.id, currentOrganizationId())
                    .pipe(Effect.orDie)
            })
        }

        purge(
            input: Parameters<CdnServiceShape['purge']>[0]
        ): ReturnType<CdnServiceShape['purge']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const targetsIssue = validatePurgeTargets({
                    kind: input.kind,
                    targets: input.targets,
                })
                if (targetsIssue !== null) {
                    return yield* this.recordPurge({
                        row,
                        kind: input.kind,
                        targets: input.targets,
                        provider: {
                            status: 'refused',
                            reasonCode: 'invalid_target',
                            detail: { reason: targetsIssue },
                        },
                        actor: input.requesterId,
                    })
                }
                if (row.provider === 'none') {
                    return yield* this.recordPurge({
                        row,
                        kind: input.kind,
                        targets: input.targets,
                        provider: this.refusal(
                            'This configuration has no purge provider; it is declarative and nothing was sent.'
                        ),
                        actor: input.requesterId,
                    })
                }
                const facts = yield* this.publishedFacts()
                if (!facts.known) {
                    return yield* this.recordPurge({
                        row,
                        kind: input.kind,
                        targets: input.targets,
                        provider: {
                            status: 'refused',
                            reasonCode: 'invalid_target',
                            detail: {
                                reason: 'The published ingress hosts could not be read, so the target host could not be verified.',
                            },
                        },
                        actor: input.requesterId,
                    })
                }
                if (!facts.hosts.has(row.host)) {
                    return yield* this.recordPurge({
                        row,
                        kind: input.kind,
                        targets: input.targets,
                        provider: {
                            status: 'refused',
                            reasonCode: 'invalid_target',
                            detail: {
                                reason: `Host '${row.host}' is not served by an active ingress publication.`,
                            },
                        },
                        actor: input.requesterId,
                    })
                }
                const provider = yield* CdnPurgeProviderPort
                const outcome = yield* provider.purge({
                    host: row.host,
                    kind: input.kind,
                    targets: input.targets,
                })
                return yield* this.recordPurge({
                    row,
                    kind: input.kind,
                    targets: input.targets,
                    provider: outcome,
                    actor: input.requesterId,
                })
            })
        }

        purges(
            input: Parameters<CdnServiceShape['purges']>[0]
        ): ReturnType<CdnServiceShape['purges']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForRead(input.id, input.requesterId)
                const repository = yield* CdnRepository
                const rows = yield* repository
                    .listPurges(input.id, input.limit)
                    .pipe(Effect.orDie)
                return rows.map(toPurgeView)
            })
        }

        status(
            _input: Parameters<CdnServiceShape['status']>[0]
        ): ReturnType<CdnServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* CdnRepository
                const facts = yield* this.publishedFacts()
                const rows = yield* repository
                    .list({
                        organizationId: currentOrganizationId(),
                        limit: 200,
                    })
                    .pipe(Effect.orDie)
                const provider = yield* CdnPurgeProviderPort
                const configured = provider.configured()
                const byHost = new Map(
                    rows.map((row) => [row.host, row.id] as const)
                )
                const hosts: CdnHostStatusView[] = []
                for (const host of [...facts.hosts].sort((left, right) =>
                    left.localeCompare(right)
                )) {
                    hosts.push({
                        host,
                        published: true,
                        configurationId: byHost.get(host) ?? null,
                    })
                }
                for (const row of rows) {
                    if (facts.hosts.has(row.host)) continue
                    hosts.push({
                        host: row.host,
                        published: false,
                        configurationId: row.id,
                    })
                }
                return {
                    providerConfigured: configured,
                    provider: configured
                        ? ('http' as const)
                        : ('none' as const),
                    hosts,
                    publishedHostsKnown: facts.known,
                    generatedAt: new Date().toISOString(),
                }
            })
        }
    }
}
