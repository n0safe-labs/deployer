import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { FeatureFlagRow } from '@deployer/schema/global/platform/feature-flag'
import type { RuntimeCapabilityPolicyRow } from '@deployer/schema/global/runtime/capability-policy'

import {
    normalizeChangedKeys,
} from './runtime-app.h05-watch.rules'

import type {
    RuntimeAppWatchCommitInput,
    RuntimeAppWatchCommitResult,
    RuntimeAppWatchCursorRecord,
    RuntimeAppWatchEventRecord,
    RuntimeAppWatchHead,
    RuntimeAppWatchPersistence,
    RuntimeAppWatchPruneOptions,
    RuntimeAppWatchPruneResult,
} from './runtime-app.h05-watch.repository'
import type {
    RuntimeAppRepositoryShape,
    RuntimeDeploymentRecord,
    RuntimeEnvironmentVariableRow,
} from './runtime-app.repository'

export type MemoryWatchState = {
    readonly heads: Map<string, RuntimeAppWatchHead>
    readonly events: RuntimeAppWatchEventRecord[]
    readonly cursors: Map<string, RuntimeAppWatchCursorRecord>
    nextEventId: number
    nextCursorId: number
    readonly listeners: Map<string, Set<() => void>>
    readonly globalListeners: Set<() => void>
    listenerCloseCount: number
}

export function createMemoryWatchState(): MemoryWatchState {
    return {
        heads: new Map(),
        events: [],
        cursors: new Map(),
        nextEventId: 1,
        nextCursorId: 1,
        listeners: new Map(),
        globalListeners: new Set(),
        listenerCloseCount: 0,
    }
}

function cloneHead(head: RuntimeAppWatchHead): RuntimeAppWatchHead {
    return { ...head, lastModified: new Date(head.lastModified.getTime()) }
}

function cloneEvent(
    event: RuntimeAppWatchEventRecord
): RuntimeAppWatchEventRecord {
    return {
        ...event,
        changedKeys: [...event.changedKeys],
        event: JSON.parse(JSON.stringify(event.event)) as Record<
            string,
            unknown
        >,
        lastModified: new Date(event.lastModified.getTime()),
        createdAt: new Date(event.createdAt.getTime()),
    }
}

function cloneCursor(
    cursor: RuntimeAppWatchCursorRecord
): RuntimeAppWatchCursorRecord {
    return {
        ...cursor,
        createdAt: new Date(cursor.createdAt.getTime()),
        expiresAt: new Date(cursor.expiresAt.getTime()),
    }
}

function eventsForScope(
    state: MemoryWatchState,
    scopeKey: string
): RuntimeAppWatchEventRecord[] {
    return state.events
        .filter((event) => event.scopeKey === scopeKey)
        .sort((left, right) => left.sequence - right.sequence)
}

function pruneState(
    state: MemoryWatchState,
    now: Date,
    options: RuntimeAppWatchPruneOptions
): RuntimeAppWatchPruneResult {
    const batchLimit = Math.max(1, Math.trunc(options.batchLimit ?? 500))
    const cutoff = new Date(
        now.getTime() - options.retentionHours * 60 * 60 * 1000
    )
    let cursorsDeleted = 0
    const expired = [...state.cursors.values()]
        .filter((cursor) => cursor.expiresAt.getTime() <= now.getTime())
        .sort(
            (left, right) =>
                left.expiresAt.getTime() - right.expiresAt.getTime()
        )
        .slice(0, batchLimit)
    for (const cursor of expired) {
        state.cursors.delete(cursor.id)
        cursorsDeleted += 1
    }

    let eventsDeleted = 0
    const oldEvents = state.events
        .filter((event) => event.createdAt.getTime() < cutoff.getTime())
        .sort(
            (left, right) =>
                left.createdAt.getTime() - right.createdAt.getTime()
        )
        .slice(0, batchLimit)
    if (oldEvents.length > 0) {
        const doomed = new Set(oldEvents.map((event) => event.id))
        removeEvents(state, doomed)
        eventsDeleted += oldEvents.length
    }

    const byScope = new Map<string, RuntimeAppWatchEventRecord[]>()
    for (const event of state.events) {
        const list = byScope.get(event.scopeKey)
        if (list === undefined) byScope.set(event.scopeKey, [event])
        else list.push(event)
    }
    const overMax: RuntimeAppWatchEventRecord[] = []
    for (const list of byScope.values()) {
        list.sort((left, right) => right.sequence - left.sequence)
        for (
            let index = options.maxEventsPerScope;
            index < list.length;
            index += 1
        ) {
            const event = list[index]
            if (event !== undefined) overMax.push(event)
        }
    }
    overMax.sort((left, right) => left.id - right.id)
    const boundedOverMax = overMax.slice(0, batchLimit)
    if (boundedOverMax.length > 0) {
        const doomed = new Set(boundedOverMax.map((event) => event.id))
        removeEvents(state, doomed)
        eventsDeleted += boundedOverMax.length
    }
    return { eventsDeleted, cursorsDeleted }
}

function removeEvents(state: MemoryWatchState, doomed: Set<number>): void {
    if (doomed.size === 0) return
    const kept = state.events.filter((event) => !doomed.has(event.id))
    state.events.length = 0
    state.events.push(...kept)
}

export function createMemoryWatchPersistence(
    sharedState: MemoryWatchState = createMemoryWatchState()
): {
    readonly state: MemoryWatchState
    readonly persistence: RuntimeAppWatchPersistence
} {
    const state = sharedState
    const persistence: RuntimeAppWatchPersistence = {
        watchHead: (scopeKey) => {
            const head = state.heads.get(scopeKey)
            return Promise.resolve(
                head === undefined ? null : cloneHead(head)
            )
        },
        latestWatchEvent: (scopeKey) => {
            const events = eventsForScope(state, scopeKey)
            const latest = events[events.length - 1]
            return Promise.resolve(
                latest === undefined ? null : cloneEvent(latest)
            )
        },
        latestWatchEventAfter: (scopeKey, afterSequence) => {
            const events = eventsForScope(state, scopeKey).filter(
                (event) => event.sequence > afterSequence
            )
            const latest = events[events.length - 1]
            return Promise.resolve(
                latest === undefined ? null : cloneEvent(latest)
            )
        },
        listWatchEventsAfter: (scopeKey, afterSequence, limit) => {
            return Promise.resolve(
                eventsForScope(state, scopeKey)
                    .filter((event) => event.sequence > afterSequence)
                    .slice(0, Math.max(1, Math.trunc(limit)))
                    .map(cloneEvent)
            )
        },
        oldestWatchEventSequence: (scopeKey) => {
            const events = eventsForScope(state, scopeKey)
            return Promise.resolve(events[0]?.sequence ?? null)
        },
        commitWatchSnapshot: (
            input: RuntimeAppWatchCommitInput
        ): Promise<RuntimeAppWatchCommitResult> => {
            const existing = state.heads.get(input.scope.scopeKey)
            if (
                existing?.revision === input.revision &&
                existing.etag === input.etag
            ) {
                return Promise.resolve({
                    head: cloneHead(existing),
                    event: null,
                    created: false,
                })
            }
            const previous = eventsForScope(state, input.scope.scopeKey).at(-1)
            const changedKeys = normalizeChangedKeys(
                previous === undefined
                    ? input.initialChangedKeys
                    : input.diff(previous.event)
            )
            const sequence = (existing?.sequence ?? 0) + 1
            const event: RuntimeAppWatchEventRecord = {
                id: state.nextEventId++,
                scopeKey: input.scope.scopeKey,
                kind: input.scope.kind,
                organizationId: input.scope.organizationId,
                sequence,
                revision: input.revision,
                etag: input.etag,
                changedKeys,
                event: { ...input.event, changedKeys },
                lastModified: new Date(input.lastModified.getTime()),
                createdAt: new Date(input.now.getTime()),
            }
            state.events.push(event)
            const head: RuntimeAppWatchHead = {
                scopeKey: input.scope.scopeKey,
                kind: input.scope.kind,
                organizationId: input.scope.organizationId,
                projectId: input.scope.projectId,
                environmentId: input.scope.environmentId,
                environment: input.scope.environment,
                serviceId: input.scope.serviceId,
                deploymentId: input.scope.deploymentId,
                workloadId: input.scope.workloadId,
                subjectKey: input.scope.subjectKey,
                revision: input.revision,
                etag: input.etag,
                lastModified: new Date(input.lastModified.getTime()),
                sequence,
            }
            state.heads.set(input.scope.scopeKey, head)
            pruneState(state, input.now, {
                retentionHours: input.retentionHours,
                maxEventsPerScope: input.maxEventsPerScope,
                batchLimit: input.pruneBatchLimit ?? 500,
            })
            return Promise.resolve({
                head: cloneHead(head),
                event: cloneEvent(event),
                created: existing === undefined,
            })
        },
        createWatchCursor: (input) => {
            const id = `wcur_${String(state.nextCursorId++).padStart(12, '0')}`
            const cursor: RuntimeAppWatchCursorRecord = {
                id,
                kind: input.kind,
                scopeKey: input.scopeKey,
                organizationId: input.organizationId,
                lastSequence: input.lastSequence,
                createdAt: new Date(input.now.getTime()),
                expiresAt: new Date(
                    input.now.getTime() + input.ttlSeconds * 1000
                ),
            }
            state.cursors.set(id, cursor)
            return Promise.resolve(cloneCursor(cursor))
        },
        getWatchCursor: (id) => {
            const cursor = state.cursors.get(id)
            return Promise.resolve(
                cursor === undefined ? null : cloneCursor(cursor)
            )
        },
        pruneWatch: (now, options) =>
            Promise.resolve(pruneState(state, now, options)),
        prune: (now, options = {}) =>
            Promise.resolve(
                pruneState(state, now, {
                    retentionHours: options.retentionHours ?? 168,
                    maxEventsPerScope: options.maxEventsPerScope ?? 1000,
                    ...(options.batchLimit === undefined
                        ? {}
                        : { batchLimit: options.batchLimit }),
                })
            ),
    }
    return { state, persistence }
}

export function notifyMemoryWatch(
    state: MemoryWatchState,
    scopeKey?: string
): void {
    for (const listener of [...state.globalListeners]) listener()
    if (scopeKey !== undefined) {
        for (const listener of [...(state.listeners.get(scopeKey) ?? [])]) {
            listener()
        }
    } else {
        for (const listeners of state.listeners.values()) {
            for (const listener of [...listeners]) listener()
        }
    }
}

export function watchListenerFor(
    state: MemoryWatchState,
    scopeKey?: string
): (onChange: () => void) => Promise<() => Promise<void>> {
    return (onChange) => {
        if (scopeKey === undefined) {
            state.globalListeners.add(onChange)
            return Promise.resolve(() => {
                state.globalListeners.delete(onChange)
                state.listenerCloseCount += 1
                return Promise.resolve()
            })
        }
        const listeners = state.listeners.get(scopeKey) ?? new Set()
        listeners.add(onChange)
        state.listeners.set(scopeKey, listeners)
        return Promise.resolve(() => {
            listeners.delete(onChange)
            if (listeners.size === 0) state.listeners.delete(scopeKey)
            state.listenerCloseCount += 1
            return Promise.resolve()
        })
    }
}

export function createTestRuntimeAppRepository(options: {
    readonly claims: WorkloadAssertionClaims
    readonly watchState?: MemoryWatchState
    readonly record?: RuntimeDeploymentRecord | null
    readonly environmentRows?: RuntimeEnvironmentVariableRow[]
    readonly flags?: FeatureFlagRow[]
    readonly policies?: RuntimeCapabilityPolicyRow[]
    readonly failListen?: boolean
}): RuntimeAppRepositoryShape & {
    readonly watchState: MemoryWatchState
    triggerChange: () => void
    failFlags: boolean
} {
    const watchState = options.watchState ?? createMemoryWatchState()
    const { persistence } = createMemoryWatchPersistence(watchState)
    const record: RuntimeDeploymentRecord | null =
        options.record === undefined
            ? {
                  deployment: {
                      id: options.claims.deploymentId,
                      organizationId: options.claims.organizationId,
                      serviceId: options.claims.serviceId,
                      environment: options.claims.environment,
                      environmentId: options.claims.environmentId,
                      releaseManifest: {
                          planHash: 'plan_hash_1',
                          createdAt: '2026-01-01T00:00:00.000Z',
                          effectiveConfig: {
                              logLevel: 'info',
                              apiToken: 'secret-value',
                          },
                          environmentVariables: {
                              DATABASE_URL: { ref: 'secret_ref', hash: 'hash' },
                          },
                      },
                      containerImage: 'ghcr.io/acme/app:v1',
                      imageDigest: 'sha256:abc',
                      deployStartedAt: new Date('2026-01-02T00:00:00.000Z'),
                      createdAt: new Date('2026-01-01T00:00:00.000Z'),
                      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
                  },
                  service: {
                      id: options.claims.serviceId,
                      organizationId: options.claims.organizationId,
                      projectId: options.claims.projectId,
                      replicas: 2,
                  },
              }
            : options.record
    const environmentRows = options.environmentRows ?? [
        {
            key: 'PUBLIC_URL',
            value: 'https://example.test',
            serviceId: null,
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
    ]
    const flags = options.flags ?? []
    const policies = options.policies ?? []
    const repo: RuntimeAppRepositoryShape & {
        readonly watchState: MemoryWatchState
        triggerChange: () => void
        failFlags: boolean
    } = {
        ...persistence,
        watchState,
        failFlags: false,
        triggerChange: () => { notifyMemoryWatch(watchState); },
        deployment: () => Promise.resolve(record),
        nonSecretEnvironmentValues: () => Promise.resolve(environmentRows),
        flagsForWorkload: () => {
            if (repo.failFlags) {
                return Promise.reject(new Error('flags unavailable'))
            }
            return Promise.resolve(flags)
        },
        flagsForKey: (_claims, key) =>
            Promise.resolve(flags.filter((row) => row.key === key)),
        policiesForWorkload: () => Promise.resolve(policies),
        listenRuntimeAppChanges: (onChange) => {
            if (options.failListen === true) {
                return Promise.reject(new Error('listen unavailable'))
            }
            return watchListenerFor(watchState)(onChange)
        },
        emitLogs: () => Promise.resolve([]),
        readLogRetentionPolicy: () => Promise.resolve(null),
        logHistoryPage: () =>
            Promise.resolve({ rows: [], truncated: false }),
        logHistoryTail: () => Promise.resolve([]),
        logHistoryAfter: () => Promise.resolve([]),
        listenLogChanges: () => Promise.resolve(() => Promise.resolve()),
        scrapeSettings: () => Promise.resolve(null),
        metricCatalog: () => Promise.resolve([]),
        metricSeriesData: () =>
            Promise.resolve({
                source: 'none' as const,
                points: [],
                retentionFrom: null,
            }),
        recordUsageSamples: () => Promise.resolve(0),
        usageSeries: () => Promise.resolve([]),
    }
    return repo
}
