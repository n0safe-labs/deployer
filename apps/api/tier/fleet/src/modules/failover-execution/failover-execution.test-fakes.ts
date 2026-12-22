import { Effect } from 'effect'


import type {
    FailoverOperation,
    FleetFailoverAuditEventRow,
    FleetFailoverExecutionRow,
    FleetFailoverExecutionStepRow,
    FleetFailoverIdempotencyRow,
    FleetGameDayDrillRow,
    NewFleetFailoverAuditEventRow,
    NewFleetFailoverExecutionRow,
    NewFleetFailoverExecutionStepRow,
    NewFleetFailoverIdempotencyRow,
    NewFleetGameDayDrillRow,
} from '@deployer/schema/global/fleet/failover-execution'

import type {
    CreateDnsRecordInput,
    DnsProviderAccountRef,
    DnsProviderRecord,
    DnsProviderZone,
} from '@/shared/dns/dns-provider.interface'

import { FailoverExecutionConflictError } from './failover-execution.errors'
import {
    FailoverCapabilityRefusal,
    type FailoverFactsPortShape,
    type FailoverFactsInput,
    type FailoverSwitchAvailabilityInput,
    type FailoverSwitchPortShape,
    type FailoverSwitchResult,
    type FailoverTrafficEndpoint,
    type FailoverTrafficEndpoints,
    type FailoverTrafficRoute,
    type FailoverTrafficTransportShape,
    type NewFailoverTrafficRoute,
} from './failover-execution.ports'


import type {
    FailoverDrillListFilter,
    FailoverExecutionListFilter,
    FailoverExecutionRepositoryShape,
    UpdateDrillInput,
    UpdateExecutionInput,
    UpdateStepInput,
} from './failover-execution.repository'
import type { FailoverSwitchAvailability } from './failover-execution.rules'
import type { FailoverFacts } from './failover-execution.rules'
import type {
    FailoverTrafficCapability,
    FailoverTrafficEndpointInput,
    FailoverTrafficMode,
} from './failover-execution.traffic'

let sequence = 0

function nextId(prefix: string): string {
    sequence += 1
    const suffix = String(sequence).padStart(12, '0')
    return `${prefix}-${suffix}`
}

export function availableFact<T>(
    value: T,
    source = 'fake-source'
): { readonly available: true; readonly source: string; readonly value: T } {
    return { available: true, source, value }
}

export function unavailableFact(
    dependency: string,
    reason = `${dependency} source is unavailable`
): {
    readonly available: false
    readonly source: string
    readonly dependency: string
    readonly reason: string
} {
    return {
        available: false,
        source: 'fake-source',
        dependency,
        reason,
    }
}

export function goodFacts(over: Partial<FailoverFacts> = {}): FailoverFacts {
    return {
        targetRegion: availableFact({
            region: 'us-1',
            available: true,
            ready: true,
            detail: 'Target region us-1 has an active schedulable node.',
        }),
        sourcePrimary: availableFact({
            region: 'eu-1',
            alive: true,
            leaseHeld: false,
            detail: 'Source primary is reachable; advisory lease is released.',
        }),
        quorum: availableFact({
            healthy: true,
            managerCount: 3,
            detail: 'Swarm quorum healthy with 3 managers.',
        }),
        replication: availableFact({
            lagSeconds: 12,
            dependentResourcesReady: true,
            detail: 'Replication lag 12s; dependent resources ready.',
        }),
        ...over,
    }
}

export class FakeFactsPort implements FailoverFactsPortShape {
    calls: FailoverFactsInput[] = []
    facts: FailoverFacts

    constructor(facts: FailoverFacts = goodFacts()) {
        this.facts = facts
    }

    readFacts(input: FailoverFactsInput): Effect.Effect<FailoverFacts> {
        this.calls.push(input)
        return Effect.succeed(this.facts)
    }
}

export function switchAvailable(
    detail = 'Global DNS switch fake is available.'
): FailoverSwitchAvailability {
    return { available: true, dependency: 'global-dns-switch', detail }
}

export function switchUnavailable(
    over: Partial<{
        code: string
        dependency: string
        reason: string
        manualPath: string
    }> = {}
): FailoverSwitchAvailability {
    return {
        available: false,
        code: over.code ?? 'dns_switch_unavailable',
        dependency: over.dependency ?? 'global-dns-switch',
        reason:
            over.reason ??
            'No real global DNS/entry traffic switch capability is configured.',
        manualPath:
            over.manualPath ??
            'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
    }
}

export function capabilityFailure(input: {
    readonly code: string
    readonly dependency?: string
    readonly reason?: string
    readonly manualPath?: string
}): FailoverCapabilityRefusal {
    return new FailoverCapabilityRefusal({
        code: input.code,
        dependency: input.dependency ?? 'global-dns-switch',
        reason: input.reason ?? `Capability refused with ${input.code}.`,
        manualPath:
            input.manualPath ??
            'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
    })
}

export type FakeSwitchBehavior = {
    readonly availability?: (
        input?: FailoverSwitchAvailabilityInput
    ) => Effect.Effect<FailoverSwitchAvailability>
    readonly switchTraffic?: (
        input: unknown
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
    readonly verifyTraffic?: (
        input: unknown
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
    readonly rollbackTraffic?: (
        input: unknown
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
}

export class FakeSwitchPort implements FailoverSwitchPortShape {
    availabilityCalls = 0
    switchCalls: unknown[] = []
    verifyCalls: unknown[] = []
    rollbackCalls: unknown[] = []
    behavior: FakeSwitchBehavior

    constructor(behavior: FakeSwitchBehavior = {}) {
        this.behavior = behavior
    }

    availability(
        input?: FailoverSwitchAvailabilityInput
    ): ReturnType<FailoverSwitchPortShape['availability']> {
        this.availabilityCalls += 1
        return (
            this.behavior.availability?.(input) ??
            Effect.succeed(switchAvailable())
        )
    }

    switchTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['switchTraffic']> {
        this.switchCalls.push(input)
        return (
            this.behavior.switchTraffic?.(input) ??
            Effect.succeed({ detail: 'Traffic switched to the target region.' })
        )
    }

    verifyTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['verifyTraffic']> {
        this.verifyCalls.push(input)
        return (
            this.behavior.verifyTraffic?.(input) ??
            Effect.succeed({ detail: 'Target traffic verified.' })
        )
    }

    rollbackTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['rollbackTraffic']> {
        this.rollbackCalls.push(input)
        return (
            this.behavior.rollbackTraffic?.(input) ??
            Effect.succeed({ detail: 'Traffic restored to the source region.' })
        )
    }
}

export type FakeTrafficEndpointSpec = {
    readonly kind?: 'dns' | 'edge'
    readonly values: readonly string[]
    readonly weight?: number
}

export type FakeTrafficTransportOptions = {
    readonly mode?: FailoverTrafficMode
    readonly targetWeight?: number
    readonly dependency?: string
    readonly detail?: string
    readonly capability?: FailoverTrafficCapability
    readonly endpoints?: Readonly<Record<string, FakeTrafficEndpointSpec>>
    readonly routes?: readonly FailoverTrafficRoute[]
    readonly onCapability?: () => Effect.Effect<FailoverTrafficCapability>
    readonly onEndpoints?: (
        input: FailoverTrafficEndpointInput
    ) => Effect.Effect<FailoverTrafficEndpoints, FailoverCapabilityRefusal>
    readonly onListRoutes?: () => Effect.Effect<
        readonly FailoverTrafficRoute[],
        FailoverCapabilityRefusal
    >
    readonly onCreateRoute?: (
        route: NewFailoverTrafficRoute
    ) => Effect.Effect<FailoverTrafficRoute, FailoverCapabilityRefusal>
    readonly onUpdateRoute?: (
        route: FailoverTrafficRoute,
        update: { readonly weight: number | null }
    ) => Effect.Effect<FailoverTrafficRoute, FailoverCapabilityRefusal>
    readonly onDeleteRoute?: (
        route: FailoverTrafficRoute
    ) => Effect.Effect<void, FailoverCapabilityRefusal>
}

/**
 * In-memory fake DNS/edge routing transport for tests: the switch adapter's
 * real planner, idempotency, verification and restore logic runs over it.
 */
export class FakeTrafficTransport implements FailoverTrafficTransportShape {
    routes: FailoverTrafficRoute[]
    private options: FakeTrafficTransportOptions
    private sequence = 0
    calls = {
        capability: 0,
        endpoints: 0,
        listRoutes: 0,
        createRoute: 0,
        updateRoute: 0,
        deleteRoute: 0,
    }

    constructor(options: FakeTrafficTransportOptions = {}) {
        this.options = options
        this.routes = [...(options.routes ?? [])]
    }

    capability(): ReturnType<FailoverTrafficTransportShape['capability']> {
        this.calls.capability += 1
        if (this.options.onCapability !== undefined) {
            return this.options.onCapability()
        }
        if (this.options.capability !== undefined) {
            return Effect.succeed(this.options.capability)
        }
        return Effect.succeed({
            available: true,
            dependency: this.options.dependency ?? 'edge-traffic-control',
            mode: this.options.mode ?? 'weighted',
            targetWeight: this.options.targetWeight ?? 100,
            detail:
                this.options.detail ??
                'Fake weighted DNS/edge traffic transport is available.',
        } satisfies FailoverTrafficCapability)
    }

    endpoints(
        input: FailoverTrafficEndpointInput
    ): ReturnType<FailoverTrafficTransportShape['endpoints']> {
        this.calls.endpoints += 1
        if (this.options.onEndpoints !== undefined) {
            return this.options.onEndpoints(input)
        }
        const from = this.endpointsFor(input.fromRegion)
        const to = this.endpointsFor(input.toRegion)
        if (from === null || to === null) {
            const missing = from === null ? input.fromRegion : input.toRegion
            return Effect.fail(
                new FailoverCapabilityRefusal({
                    code: 'region_no_traffic_endpoints',
                    dependency: `region:${missing}`,
                    reason: `Fake transport has no endpoints for region '${missing}'.`,
                })
            )
        }
        return Effect.succeed({ from, to })
    }

    private endpointsFor(region: string): FailoverTrafficEndpoint[] | null {
        if (this.options.endpoints === undefined) {
            return [
                {
                    region,
                    kind: 'edge',
                    value: `${region}-edge`,
                    weight: this.options.targetWeight,
                },
            ]
        }
        const spec = this.options.endpoints[region]
        if (spec === undefined) return null
        return spec.values.map((value) => ({
            region,
            kind: spec.kind ?? 'edge',
            value,
            weight: spec.weight,
        }))
    }

    listRoutes(): ReturnType<FailoverTrafficTransportShape['listRoutes']> {
        this.calls.listRoutes += 1
        if (this.options.onListRoutes !== undefined) {
            return this.options.onListRoutes()
        }
        return Effect.succeed([...this.routes])
    }

    createRoute(
        route: NewFailoverTrafficRoute
    ): ReturnType<FailoverTrafficTransportShape['createRoute']> {
        this.calls.createRoute += 1
        if (this.options.onCreateRoute !== undefined) {
            return this.options.onCreateRoute(route)
        }
        this.sequence += 1
        const created: FailoverTrafficRoute = {
            ...route,
            id: route.id ?? `fake-route-${String(this.sequence)}`,
        }
        this.routes.push(created)
        return Effect.succeed(created)
    }

    updateRoute(
        route: FailoverTrafficRoute,
        update: { readonly weight: number | null }
    ): ReturnType<FailoverTrafficTransportShape['updateRoute']> {
        this.calls.updateRoute += 1
        if (this.options.onUpdateRoute !== undefined) {
            return this.options.onUpdateRoute(route, update)
        }
        const index = this.routes.findIndex(
            (candidate) => candidate.id === route.id
        )
        if (index < 0) {
            return Effect.fail(
                new FailoverCapabilityRefusal({
                    code: 'traffic_route_missing',
                    dependency: route.provider,
                    reason: `Fake transport route '${route.id}' no longer exists.`,
                })
            )
        }
        const updated: FailoverTrafficRoute = {
            ...route,
            weight: update.weight,
        }
        this.routes[index] = updated
        return Effect.succeed(updated)
    }

    deleteRoute(
        route: FailoverTrafficRoute
    ): ReturnType<FailoverTrafficTransportShape['deleteRoute']> {
        this.calls.deleteRoute += 1
        if (this.options.onDeleteRoute !== undefined) {
            return this.options.onDeleteRoute(route)
        }
        this.routes = this.routes.filter(
            (candidate) => candidate.id !== route.id
        )
        return Effect.void
    }
}

export function fakeEdgeRoute(
    over: Partial<FailoverTrafficRoute> = {}
): FailoverTrafficRoute {
    return {
        id: over.id ?? 'route-eu-1',
        kind: over.kind ?? 'edge',
        provider: over.provider ?? 'edge-traffic',
        accountId: over.accountId ?? null,
        zoneId: over.zoneId ?? null,
        name: over.name ?? 'app.example.com',
        type: over.type ?? 'EDGE',
        value: over.value ?? 'eu-1-edge',
        weight: over.weight ?? null,
        ttl: over.ttl,
        proxied: over.proxied,
        comment: over.comment,
        tags: over.tags,
    }
}

export function fakeDnsRoute(
    over: Partial<FailoverTrafficRoute> = {}
): FailoverTrafficRoute {
    return {
        id: over.id ?? 'dns-record-1',
        kind: over.kind ?? 'dns',
        provider: over.provider ?? 'cloudflare',
        accountId: over.accountId ?? 'dns-account-1',
        zoneId: over.zoneId ?? 'zone-1',
        name: over.name ?? 'app.example.com',
        type: over.type ?? 'A',
        value: over.value ?? '198.51.100.10',
        weight: over.weight ?? null,
        ttl: over.ttl,
        proxied: over.proxied,
        comment: over.comment,
        tags: over.tags,
    }
}

export class FakeDnsProviderRegistry {
    providerTypes: string[]
    accounts = new Map<string, DnsProviderAccountRef[]>()
    zones = new Map<string, DnsProviderZone[]>()
    records = new Map<string, DnsProviderRecord[]>()
    private sequence = 0

    constructor(
        input: {
            readonly providerTypes?: readonly string[]
            readonly accounts?: Readonly<
                Record<string, readonly DnsProviderAccountRef[]>
            >
            readonly zones?: Readonly<
                Record<string, readonly DnsProviderZone[]>
            >
            readonly records?: Readonly<
                Record<string, readonly DnsProviderRecord[]>
            >
        } = {}
    ) {
        this.providerTypes = [...(input.providerTypes ?? ['cloudflare'])]
        for (const [type, list] of Object.entries(input.accounts ?? {})) {
            this.accounts.set(type, [...list])
        }
        for (const [key, list] of Object.entries(input.zones ?? {})) {
            this.zones.set(key, [...list])
        }
        for (const [key, list] of Object.entries(input.records ?? {})) {
            this.records.set(key, [...list])
        }
    }

    private zoneKey(account: DnsProviderAccountRef, zoneId: string): string {
        return `${account.providerId}|${zoneId}`
    }

    listProviderTypes(): Effect.Effect<string[]> {
        return Effect.succeed([...this.providerTypes])
    }

    listAccounts(providerType: string): Effect.Effect<DnsProviderAccountRef[]> {
        return Effect.succeed([...(this.accounts.get(providerType) ?? [])])
    }

    listZones(
        account: DnsProviderAccountRef
    ): Effect.Effect<DnsProviderZone[]> {
        return Effect.succeed([...(this.zones.get(account.providerId) ?? [])])
    }

    findZoneForHostname(
        account: DnsProviderAccountRef,
        hostname: string
    ): Effect.Effect<{ zoneId: string; zoneName: string } | null> {
        const clean = hostname.toLowerCase().replace(/\.$/, '')
        const zone = (this.zones.get(account.providerId) ?? []).find(
            (candidate) =>
                clean === candidate.name.toLowerCase() ||
                clean.endsWith(`.${candidate.name.toLowerCase()}`)
        )
        return Effect.succeed(
            zone === undefined ? null : { zoneId: zone.id, zoneName: zone.name }
        )
    }

    listRecords(
        account: DnsProviderAccountRef,
        zoneId: string
    ): Effect.Effect<DnsProviderRecord[]> {
        return Effect.succeed([
            ...(this.records.get(this.zoneKey(account, zoneId)) ?? []),
        ])
    }

    createRecord(
        account: DnsProviderAccountRef,
        input: CreateDnsRecordInput
    ): Effect.Effect<DnsProviderRecord, Error> {
        if (
            input.type !== 'A' &&
            input.type !== 'AAAA' &&
            input.type !== 'CNAME' &&
            input.type !== 'TXT' &&
            input.type !== 'NS'
        ) {
            return Effect.fail(
                new Error(`Fake DNS registry does not support ${input.type}`)
            )
        }
        this.sequence += 1
        const record: DnsProviderRecord = {
            id: `fake-dns-record-${String(this.sequence)}`,
            zoneId: input.zoneId,
            name: input.name,
            type: input.type,
            content: input.content,
            ttl: input.ttl ?? 1,
            proxied: input.proxied ?? false,
            comment: input.comment ?? null,
            tags: input.tags ?? [],
        }
        const key = this.zoneKey(account, input.zoneId)
        const list = this.records.get(key) ?? []
        list.push(record)
        this.records.set(key, list)
        return Effect.succeed(record)
    }

    deleteRecord(
        account: DnsProviderAccountRef,
        zoneId: string,
        recordId: string
    ): Effect.Effect<void> {
        const key = this.zoneKey(account, zoneId)
        const list = this.records.get(key) ?? []
        this.records.set(
            key,
            list.filter((record) => record.id !== recordId)
        )
        return Effect.void
    }
}

export class InMemoryFailoverRepository implements FailoverExecutionRepositoryShape {
    executions = new Map<string, FleetFailoverExecutionRow>()
    steps = new Map<string, FleetFailoverExecutionStepRow[]>()
    idempotency = new Map<string, FleetFailoverIdempotencyRow>()
    drills = new Map<string, FleetGameDayDrillRow>()
    audits: FleetFailoverAuditEventRow[] = []
    insertedStepKeys: string[] = []

    insertExecution(
        values: NewFleetFailoverExecutionRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertExecution']> {
        const existingActive = [...this.executions.values()].find(
            (row) =>
                row.organizationId === values.organizationId &&
                row.scopeKey === values.scopeKey &&
                (row.status === 'pending' || row.status === 'running')
        )
        if (
            existingActive !== undefined &&
            (values.status === 'pending' || values.status === 'running')
        ) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'execution_in_progress',
                    reason: 'An active failover execution already exists for this tenant/environment.',
                    existingExecutionId: existingActive.id,
                })
            )
        }
        const now = new Date()
        const row: FleetFailoverExecutionRow = {
            id: values.id ?? nextId('exec'),
            organizationId: values.organizationId,
            scopeKey: values.scopeKey,
            environmentId: values.environmentId ?? null,
            projectId: values.projectId ?? null,
            fromRegion: values.fromRegion,
            toRegion: values.toRegion,
            mode: values.mode,
            status: values.status,
            simulation: values.simulation ?? false,
            idempotencyKey: values.idempotencyKey,
            plan: values.plan ?? {},
            preflight: values.preflight ?? {},
            preflightStatus: values.preflightStatus ?? 'pending',
            refusalCode: values.refusalCode ?? null,
            refusalDependency: values.refusalDependency ?? null,
            refusalManualPath: values.refusalManualPath ?? null,
            refusalReason: values.refusalReason ?? null,
            checkpoint: values.checkpoint ?? {},
            rowVersion: values.rowVersion ?? 1,
            createdBy: values.createdBy,
            updatedBy: values.updatedBy,
            startedAt: values.startedAt ?? null,
            finishedAt: values.finishedAt ?? null,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.executions.set(row.id, row)
        return Effect.succeed(row)
    }

    findExecution(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findExecution']> {
        const row = this.executions.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    findActiveExecution(
        organizationId: string,
        scopeKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findActiveExecution']> {
        const row = [...this.executions.values()].find(
            (candidate) =>
                candidate.organizationId === organizationId &&
                candidate.scopeKey === scopeKey &&
                (candidate.status === 'pending' ||
                    candidate.status === 'running')
        )
        return Effect.succeed(row ?? null)
    }

    listExecutions(
        filter: FailoverExecutionListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listExecutions']> {
        const rows = [...this.executions.values()]
            .filter(
                (row) =>
                    row.organizationId === filter.organizationId &&
                    (filter.environmentId === undefined ||
                        row.environmentId === filter.environmentId) &&
                    (filter.mode === undefined || row.mode === filter.mode) &&
                    (filter.status === undefined ||
                        row.status === filter.status)
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, filter.limit)
        return Effect.succeed(rows)
    }

    updateExecution(
        input: UpdateExecutionInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateExecution']> {
        const row = this.executions.get(input.id)
        if (
            row?.organizationId !== input.organizationId ||
            row.rowVersion !== input.expectedRowVersion
        ) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'row_version_conflict',
                    reason: 'The failover execution changed concurrently; reload and retry.',
                    existingExecutionId: input.id,
                })
            )
        }
        const updated: FleetFailoverExecutionRow = {
            ...row,
            ...(input.patch as Partial<FleetFailoverExecutionRow>),
            rowVersion: input.expectedRowVersion + 1,
        }
        this.executions.set(row.id, updated)
        return Effect.succeed(updated)
    }

    insertSteps(
        values: readonly NewFleetFailoverExecutionStepRow[]
    ): ReturnType<FailoverExecutionRepositoryShape['insertSteps']> {
        const now = new Date()
        const created = values.map((value) => {
            const row: FleetFailoverExecutionStepRow = {
                id: value.id ?? nextId('step'),
                executionId: value.executionId,
                stepKey: value.stepKey,
                kind: value.kind,
                sequence: value.sequence ?? 0,
                status: value.status,
                dependency: value.dependency ?? null,
                idempotencyKey: value.idempotencyKey,
                attempts: value.attempts ?? 0,
                simulation: value.simulation ?? false,
                detail: value.detail ?? '',
                output: value.output ?? {},
                refusalCode: value.refusalCode ?? null,
                refusalDependency: value.refusalDependency ?? null,
                refusalManualPath: value.refusalManualPath ?? null,
                refusalReason: value.refusalReason ?? null,
                startedAt: value.startedAt ?? null,
                finishedAt: value.finishedAt ?? null,
                createdAt: value.createdAt ?? now,
                updatedAt: value.updatedAt ?? now,
            }
            const list = this.steps.get(row.executionId) ?? []
            const existingIndex = list.findIndex(
                (step) => step.stepKey === row.stepKey
            )
            if (existingIndex >= 0) {
                list[existingIndex] = row
            } else {
                list.push(row)
            }
            this.steps.set(row.executionId, list)
            this.insertedStepKeys.push(row.stepKey)
            return row
        })
        return Effect.succeed(created)
    }

    listSteps(
        executionId: string
    ): ReturnType<FailoverExecutionRepositoryShape['listSteps']> {
        const rows = [...(this.steps.get(executionId) ?? [])].sort(
            (a, b) => a.sequence - b.sequence
        )
        return Effect.succeed(rows)
    }

    updateStep(
        input: UpdateStepInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateStep']> {
        const list = this.steps.get(input.executionId) ?? []
        const index = list.findIndex((step) => step.stepKey === input.stepKey)
        const existing = list[index]
        if (existing === undefined) return Effect.succeed(null)
        if (
            input.expectedStatus !== undefined &&
            existing.status !== input.expectedStatus
        ) {
            return Effect.succeed(null)
        }
        const updated: FleetFailoverExecutionStepRow = {
            ...existing,
            ...(input.patch as Partial<FleetFailoverExecutionStepRow>),
            updatedAt: input.patch.updatedAt ?? new Date(),
        }
        list[index] = updated
        this.steps.set(input.executionId, list)
        return Effect.succeed(updated)
    }

    findIdempotency(
        organizationId: string,
        operation: FailoverOperation,
        idempotencyKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findIdempotency']> {
        const key = `${organizationId}|${operation}|${idempotencyKey}`
        return Effect.succeed(this.idempotency.get(key) ?? null)
    }

    insertIdempotency(
        values: NewFleetFailoverIdempotencyRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertIdempotency']> {
        const key = `${values.organizationId}|${values.operation}|${values.idempotencyKey}`
        if (this.idempotency.has(key)) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'idempotency_conflict',
                    reason: 'That idempotency key was already used for a different request.',
                    existingExecutionId: null,
                })
            )
        }
        const row: FleetFailoverIdempotencyRow = {
            id: values.id ?? nextId('idem'),
            organizationId: values.organizationId,
            operation: values.operation,
            idempotencyKey: values.idempotencyKey,
            requestHash: values.requestHash,
            executionId: values.executionId ?? null,
            drillId: values.drillId ?? null,
            createdAt: values.createdAt ?? new Date(),
        }
        this.idempotency.set(key, row)
        return Effect.succeed(row)
    }

    appendAudit(
        values: NewFleetFailoverAuditEventRow
    ): ReturnType<FailoverExecutionRepositoryShape['appendAudit']> {
        const row: FleetFailoverAuditEventRow = {
            id: values.id ?? nextId('audit'),
            organizationId: values.organizationId,
            executionId: values.executionId ?? null,
            drillId: values.drillId ?? null,
            actorId: values.actorId,
            action: values.action,
            detail: values.detail ?? {},
            createdAt: values.createdAt ?? new Date(),
        }
        this.audits.push(row)
        return Effect.succeed(row)
    }

    insertDrill(
        values: NewFleetGameDayDrillRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertDrill']> {
        const duplicate = [...this.drills.values()].find(
            (row) =>
                row.organizationId === values.organizationId &&
                row.idempotencyKey === values.idempotencyKey
        )
        if (duplicate !== undefined) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'idempotency_conflict',
                    reason: 'That idempotency key was already used for a different drill request.',
                    existingExecutionId: null,
                })
            )
        }
        const now = new Date()
        const row: FleetGameDayDrillRow = {
            id: values.id ?? nextId('drill'),
            organizationId: values.organizationId,
            environmentId: values.environmentId ?? null,
            projectId: values.projectId ?? null,
            scenario: values.scenario,
            simulation: true,
            fromRegion: values.fromRegion,
            toRegion: values.toRegion,
            status: values.status ?? 'planned',
            checklist: values.checklist ?? [],
            notes: values.notes ?? '',
            results: values.results ?? {},
            idempotencyKey: values.idempotencyKey,
            createdBy: values.createdBy,
            executionId: values.executionId ?? null,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.drills.set(row.id, row)
        return Effect.succeed(row)
    }

    findDrill(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findDrill']> {
        const row = this.drills.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    listDrills(
        filter: FailoverDrillListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listDrills']> {
        const rows = [...this.drills.values()]
            .filter(
                (row) =>
                    row.organizationId === filter.organizationId &&
                    (filter.environmentId === undefined ||
                        row.environmentId === filter.environmentId) &&
                    (filter.status === undefined ||
                        row.status === filter.status)
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, filter.limit)
        return Effect.succeed(rows)
    }

    updateDrill(
        input: UpdateDrillInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateDrill']> {
        const row = this.drills.get(input.id)
        if (row?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: FleetGameDayDrillRow = {
            ...row,
            ...(input.patch as Partial<FleetGameDayDrillRow>),
        }
        this.drills.set(row.id, updated)
        return Effect.succeed(updated)
    }
}
