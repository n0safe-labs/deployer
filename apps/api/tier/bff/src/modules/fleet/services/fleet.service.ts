import { Context, Effect, Option, Stream } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    FleetActivity,
    FleetAdmissions,
    FleetChangeNodeResult,
    FleetContainerAction,
    FleetContainerLogs,
    FleetContainers,
    FleetEngineEvents,
    FleetEventRetention,
    FleetForceUpdateSwarmServiceResult,
    FleetImageScanHistory,
    FleetImageScanPolicy,
    FleetImages,
    FleetMembership,
    FleetNetworks,
    FleetNode,
    FleetNodeAction,
    FleetNodeDetail,
    FleetNodeLifecycleAction,
    FleetNodeLifecycleApplyResult,
    FleetNodeLifecyclePreview,
    FleetOverview,
    FleetPlatformServices,
    FleetPruneImagesResult,
    FleetRemoveSwarmServiceResult,
    FleetRollbackSwarmServiceResult,
    FleetScaleSwarmServiceResult,
    FleetServiceProvenance,
    FleetSwarmServiceDetail,
    FleetSwarmServices,
    FleetTasks,
    FleetVolumes,
} from '@deployer/bff-contracts'
import type { DockerRuntimeEventSource } from '@deployer/contracts-entities'
import {
    clusterContract,
    type ClusterTriggerNodeEvacuationInput,
    type PlanRegionFailoverInput,
    meshContract,
    nodesContract,
} from '@deployer/fleet-contracts'
import { orchestratorContract } from '@deployer/orchestrator-contracts'
import { standardErrorActions } from '@deployer/orpc-utils'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { dockerContract } from '@deployer/runtime-contracts'

import type { ServiceClientRegistry } from '@/clients/service-registry'

import { assertNodeScope } from '../../../core/node-scope'
import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { buildFleetImageScanRollup } from '../fleet-scan-rollup'
import {
    imageScanUnavailableOrpcError,
    isImageScanTablesUnavailable,
} from '../fleet-scan.errors'
import { FleetClientsPort, ScanClientsPort } from '../fleet.clients.port'
import {
    attributedNode,
    buildFleetNodes,
    buildFleetSwarmServices,
    buildFleetSwarmTasks,
    countMovingTasks,
    epochToIso,
    isScanDenied,
    nodeActions,
    summarizeCluster,
    toFleetActivityItem,
    toFleetContainer,
    toFleetEngineEvent,
    toFleetImageScanEvent,
    toFleetImageScanHistoryEntry,
    toFleetImageScanUnavailableEvent,
    toFleetNetwork,
    toFleetServiceOperation,
    toFleetTaskHistoryItem,
    type NodeMeta,
    type SwarmTaskSource,
} from '../fleet.mappers'
import {
    DEFAULT_EVENT_RETENTION_DAYS,
    FleetOpsRepository,
    type EventRetentionPolicyRecord,
    type ImageScanPolicyRecord,
} from '../repositories/fleet-ops.repository'

type Clients = Pick<ServiceClientRegistry, 'effectFor'>

const DEFAULT_PAGE = 50

/** The local node id is stable; a minute of staleness is cheaper than a mesh call per action. */
const LOCAL_NODE_CACHE_MS = 30_000

/** The names of the sources that did not answer, once each. */
function unread<T extends string>(sections: readonly Section[]): T[] {
    return [
        ...new Set(
            sections.filter((section) => !section.ok).map((s) => s.name)
        ),
    ] as T[]
}

function now(): string {
    return new Date().toISOString()
}

function isoOrNull(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function toFleetEventRetention(
    record: EventRetentionPolicyRecord
): FleetEventRetention {
    return {
        retentionDays: record.retentionDays,
        updatedAt: isoOrNull(record.updatedAt),
        updatedBy: record.updatedBy,
        defaults: { retentionDays: DEFAULT_EVENT_RETENTION_DAYS },
    }
}

function toFleetImageScanPolicy(
    record: ImageScanPolicyRecord
): FleetImageScanPolicy {
    return {
        rescanEnabled: record.rescanEnabled,
        rescanMaxAgeHours: record.rescanMaxAgeHours,
        historyRetentionDays: record.historyRetentionDays,
        historyMaxEntriesPerImage: record.historyMaxEntriesPerImage,
        updatedAt: isoOrNull(record.updatedAt),
        updatedBy: record.updatedBy,
    }
}

/**
 * The one screen event a failed scan setup or a dropped stream produces.
 *
 * The runtime reports a scan's own scanner failures as `error` events; this is only for
 * the stream itself being refused or unavailable, which is a different fact.
 */
function scanUnavailable(imageId: string, error: unknown) {
    const denied = isScanDenied(error)
    return toFleetImageScanUnavailableEvent({
        imageId,
        at: now(),
        message: denied
            ? 'This account may not read or run an image security scan on this node.'
            : 'The image security scan could not be read.',
        logLine: error instanceof Error ? error.message : String(error),
        denied,
    })
}

/**
 * Call a service client method safely: an unavailable method or failed Effect degrades to null
 * instead of breaking a read whose attribution is best-effort.
 */
function safeClientCall<A, E>(
    thunk: () => Effect.Effect<A, E>
): Effect.Effect<A | null> {
    return Effect.suspend(() => {
        try {
            return thunk().pipe(Effect.catch(() => Effect.succeed(null)))
        } catch {
            return Effect.succeed(null)
        }
    })
}

/**
 * The reads the overview and the node page share: registry, engine inventory, master, mesh
 * snapshot and pending admissions. Each leg is optional, so one dead source degrades the screen.
 */
function readCore(clients: Clients) {
    return Effect.gen(function* () {
        const nodes = clients.effectFor('fleet', nodesContract)
        const cluster = clients.effectFor('fleet', clusterContract)
        const mesh = clients.effectFor('fleet', meshContract)
        const sections: Section[] = []

        const [servers, inventory, master, snapshot, pending] =
            yield* Effect.all(
                [
                    optional(sections, 'nodes', nodes.listServers({})),
                    optional(
                        sections,
                        'engine',
                        cluster.listNodes({ includeDown: true })
                    ),
                    optional(sections, 'engine', cluster.getMaster({})),
                    optional(sections, 'mesh', mesh.membershipSnapshot({})),
                    optional(
                        sections,
                        'admissions',
                        nodes.listAdmissionRequests({
                            query: { status: 'pending' },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

        // An agent that answers "not available" is a source that was not checked, not an empty mesh.
        const meshAnswered = snapshot !== null && snapshot.available !== false
        if (snapshot !== null && !meshAnswered) {
            sections.push({
                name: 'mesh',
                ok: false,
                reason: snapshot.error ?? 'The mesh agent is not available.',
            })
        }
        const members = meshAnswered ? snapshot.nodes : null

        // The summary is computed once and shared with the rows, so the list and the
        // node detail derive their action gates from the same quorum facts.
        const summary =
            inventory === null
                ? null
                : summarizeCluster(inventory, master?.nodeId ?? null)
        const rows = buildFleetNodes({
            servers: servers?.items ?? null,
            engine: inventory,
            members,
            cluster: summary,
            masterNodeId: master?.nodeId ?? null,
            now: Date.now(),
        })

        return {
            rows,
            summary,
            pending: pending === null ? null : pending.items.length,
            sections,
        }
    })
}

class FleetServiceImpl {
    private localNode: { nodeId: string; at: number } | null = null

    constructor(private readonly now: () => number = Date.now) {}

    /**
     * The node whose engine this BFF reaches, as fleet's mesh reports it.
     *
     * An unresolved target is `null`; the caller refuses rather than guess which engine a
     * destructive action would hit.
     */
    private localNodeId() {
        return Effect.gen({ self: this }, function* () {
            const cached = this.localNode
            if (
                cached !== null &&
                this.now() - cached.at < LOCAL_NODE_CACHE_MS
            ) {
                return cached.nodeId
            }

            const clients = yield* FleetClientsPort
            const answer = yield* clients
                .effectFor('fleet', meshContract)
                .getLocalNode({})
                .pipe(Effect.catch(() => Effect.succeed(null)))

            if (answer === null) return null

            this.localNode = { nodeId: answer.nodeId, at: this.now() }
            return answer.nodeId
        })
    }

    /**
     * Attribute merged Docker rows only when the mesh proves this is the lone node.
     *
     * Runtime container/network lists are mesh-merged without a per-row node id. When more
     * than one node is present (or the mesh cannot answer), attribution stays null instead of
     * crediting the local node for rows another node may have reported.
     */
    private localAttribution() {
        return Effect.gen({ self: this }, function* () {
            const localNodeId = yield* this.localNodeId()
            if (localNodeId === null) {
                return { nodeId: null, nodeName: null }
            }
            const clients = yield* FleetClientsPort
            const snapshot = yield* safeClientCall(() =>
                clients.effectFor('fleet', meshContract).membershipSnapshot({})
            )
            if (
                snapshot === null ||
                snapshot.available === false ||
                snapshot.nodes.length !== 1 ||
                snapshot.nodes[0]?.nodeId !== localNodeId
            ) {
                return { nodeId: null, nodeName: null }
            }
            const nodes = yield* safeClientCall(() =>
                clients
                    .effectFor('fleet', clusterContract)
                    .listNodes({ includeDown: true })
            )
            return attributedNode(localNodeId, nodes)
        })
    }

    /** Resolve the local node's display name for volume attribution (target stays localNodeId). */
    private localNodeName(localNodeId: string | null) {
        return Effect.gen(function* () {
            if (localNodeId === null) return null
            const clients = yield* FleetClientsPort
            const nodes = yield* safeClientCall(() =>
                clients
                    .effectFor('fleet', clusterContract)
                    .listNodes({ includeDown: true })
            )
            return attributedNode(localNodeId, nodes).nodeName
        })
    }

    /** Fail with the typed 409 unless the requested node is the one this BFF can reach. */
    private assertNodeTarget(requestedNodeId: string) {
        return Effect.gen({ self: this }, function* () {
            const targetNodeId = yield* this.localNodeId()
            const scopeError = assertNodeScope(requestedNodeId, targetNodeId)
            if (scopeError !== null) return yield* Effect.fail(scopeError)
        })
    }

    // ─── Reads: nodes ───────────────────────────────────────────────────────

    overview() {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const core = yield* readCore(clients)
            const result: FleetOverview = {
                nodes: core.rows,
                cluster: core.summary,
                pendingAdmissions: core.pending,
                notChecked: unread<FleetOverview['notChecked'][number]>(
                    core.sections
                ),
                generatedAt: now(),
            }
            return result
        })
    }

    node(nodeId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const cluster = clients.effectFor('fleet', clusterContract)
            const core = yield* readCore(clients)
            const found =
                core.rows.find(
                    (row) => row.id === nodeId || row.swarmNodeId === nodeId
                ) ?? null

            const extra: Section[] = []
            let detailNode: FleetNode | null = found
            let tasks: FleetNodeDetail['tasks'] = []
            let movingTasks: number | null = null
            let allocation: FleetNodeDetail['allocation'] = null
            let metrics: FleetNodeDetail['metrics'] = []
            let hardware: FleetNodeDetail['hardware'] = null
            let capacity: FleetNodeDetail['capacity'] = null
            const windowMinutes = 60

            if (found !== null) {
                const registered = found.serverUrl !== null
                const [
                    taskPage,
                    allocationPage,
                    history,
                    hardwareRead,
                    capacityRead,
                ] = yield* Effect.all(
                    [
                        found.swarmNodeId === null
                            ? Effect.succeed(null)
                            : optional(
                                  extra,
                                  'tasks',
                                  cluster.listTasks({
                                      query: { nodeId: found.swarmNodeId },
                                  })
                              ),
                        registered
                            ? optional(
                                  extra,
                                  'allocation',
                                  nodes.listAllocations({
                                      query: { serverNodeId: found.id },
                                  })
                              )
                            : Effect.succeed(null),
                        registered
                            ? optional(
                                  extra,
                                  'metrics',
                                  nodes.metricsHistory({
                                      serverNodeId: found.id,
                                      windowMinutes,
                                  })
                              )
                            : Effect.succeed(null),
                        registered
                            ? optional(
                                  extra,
                                  'hardware',
                                  nodes.nodeInventory({ nodeId: found.id })
                              )
                            : Effect.succeed(null),
                        registered
                            ? optional(
                                  extra,
                                  'capacity',
                                  nodes.nodeCapacity({ nodeId: found.id })
                              )
                            : Effect.succeed(null),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

                if (taskPage !== null) {
                    tasks = taskPage.map((task) => ({
                        id: task.id,
                        serviceName: task.serviceName,
                        image: task.image,
                        slot: task.slot,
                        state: task.state,
                        desiredState: task.desiredState,
                        error: task.error,
                        updatedAt:
                            task.updatedAt === '' ? null : task.updatedAt,
                    }))
                    movingTasks = countMovingTasks(taskPage)
                }
                const mine = allocationPage?.items[0]
                if (mine !== undefined) {
                    allocation = {
                        mode: mine.allocationMode,
                        cpuMillicores: mine.cpuMillicores,
                        memoryMb: mine.memoryMb,
                        maxServices: mine.maxServices,
                        isEnabled: mine.isEnabled,
                        updatedAt: mine.updatedAt,
                    }
                }
                if (history !== null) {
                    metrics = history.points.map((point) => ({
                        at: point.at,
                        cpuUsage: point.cpuUsage,
                        memoryUsage: point.memoryUsage,
                    }))
                }
                hardware = hardwareRead
                capacity = capacityRead
                if (
                    found.scheduling !== null &&
                    found.role !== null &&
                    core.summary !== null
                ) {
                    detailNode = {
                        ...found,
                        actions: nodeActions(
                            { role: found.role, scheduling: found.scheduling },
                            core.summary,
                            movingTasks
                        ),
                    }
                }
            }

            const result: FleetNodeDetail = {
                node: detailNode,
                cluster: core.summary,
                tasks,
                movingTasks,
                allocation,
                metrics,
                hardware,
                capacity,
                metricsWindowMinutes: windowMinutes,
                // Pending admissions are an overview fact; this page has no panel
                // for them, so a failed admissions read is not a missing section.
                notChecked: unread<FleetNodeDetail['notChecked'][number]>([
                    ...core.sections.filter(
                        (section) => section.name !== 'admissions'
                    ),
                    ...extra,
                ]),
                generatedAt: now(),
            }
            return result
        })
    }

    // ─── Reads: the platform's own services (the orchestrator owns them) ────

    platformServices() {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const orchestrator = clients.effectFor(
                'orchestrator',
                orchestratorContract
            )
            const sections: Section[] = []
            const answer = yield* optional(
                sections,
                'orchestrator',
                orchestrator.services({})
            )
            const result: FleetPlatformServices = {
                mode: answer?.mode ?? null,
                services: answer?.services ?? [],
                notChecked: [
                    ...unread<'orchestrator'>(sections),
                    ...(answer?.notChecked ?? []),
                ],
                generatedAt: now(),
            }
            return result
        })
    }

    // ─── Reads: admissions ──────────────────────────────────────────────────

    admissions(
        status: 'pending' | 'approved' | 'rejected' | 'cancelled' | undefined
    ) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const sections: Section[] = []
            const [page, servers] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'admissions',
                        nodes.listAdmissionRequests({
                            query: status === undefined ? {} : { status },
                        })
                    ),
                    optional(sections, 'nodes', nodes.listServers({})),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const names = new Map(
                (servers?.items ?? []).map((server) => [
                    server.nodeId,
                    server.displayName ?? server.nodeId.slice(0, 8),
                ])
            )
            const result: FleetAdmissions = {
                items: (page?.items ?? []).map((request) => ({
                    id: request.id,
                    status: request.status,
                    cpuMillicores: request.requestedCpuMillicores,
                    memoryMb: request.requestedMemoryMb,
                    services: request.requestedServices,
                    requestedNodeId: request.requestedServerNodeId,
                    requestedNodeName:
                        request.requestedServerNodeId === null
                            ? null
                            : (names.get(request.requestedServerNodeId) ??
                              request.requestedServerNodeId.slice(0, 8)),
                    decisionNodeId: request.decisionServerNodeId,
                    requesterNote: request.requesterNote,
                    reviewerNote: request.reviewerNote,
                    reviewedAt: request.reviewedAt,
                    createdAt: request.createdAt,
                })),
                nodeOptions: (servers?.items ?? [])
                    .filter((server) => server.status !== 'revoked')
                    .map((server) => ({
                        id: server.nodeId,
                        name: names.get(server.nodeId) ?? server.nodeId,
                    })),
                notChecked:
                    unread<FleetAdmissions['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    // ─── Reads: membership ──────────────────────────────────────────────────

    membership(input?: { nodeIds?: readonly string[] | undefined }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const mesh = clients.effectFor('fleet', meshContract)
            const sections: Section[] = []
            const [snapshot, servers, overlay, guests, tokens] =
                yield* Effect.all(
                    [
                        optional(
                            sections,
                            'members',
                            mesh.membershipSnapshot({
                                query:
                                    input?.nodeIds === undefined
                                        ? {}
                                        : { nodeIds: [...input.nodeIds] },
                            })
                        ),
                        optional(sections, 'members', nodes.listServers({})),
                        optional(
                            sections,
                            'overlay',
                            mesh.overlayAdmission({})
                        ),
                        optional(sections, 'guests', mesh.listAdmissions({})),
                        optional(
                            sections,
                            'joinTokens',
                            mesh.listJoinTokens({})
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const meshAnswered =
                snapshot !== null && snapshot.available !== false
            let membersError: string | null = null
            if (snapshot !== null && !meshAnswered) {
                membersError =
                    snapshot.error ?? 'The mesh agent is not available.'
                sections.push({
                    name: 'members',
                    ok: false,
                    reason: membersError,
                })
            }
            const names = new Map(
                (servers?.items ?? []).map((server) => [
                    server.nodeId,
                    server.displayName ?? null,
                ])
            )

            // The fleet service scopes the list; an older one carries no scope, so derive the same shape from what it
            // did send rather than inventing "all" for a filtered answer.
            const scope: FleetMembership['scope'] = snapshot?.scope ?? {
                mode: !meshAnswered
                    ? 'local'
                    : (input?.nodeIds?.length ?? 0) > 0
                      ? 'selected'
                      : 'all',
                nodeIds: (snapshot?.nodes ?? [])
                    .map((member) => member.nodeId)
                    .sort(),
                selfNodeId:
                    (snapshot?.nodes ?? []).find((member) => member.isSelf)
                        ?.nodeId ?? null,
                partial: !meshAnswered,
                observedAt: snapshot?.generatedAt ?? now(),
            }

            const result: FleetMembership = {
                members: meshAnswered
                    ? snapshot.nodes.map((member) => ({
                          nodeId: member.nodeId,
                          name:
                              names.get(member.nodeId) ??
                              member.nodeId.slice(0, 8),
                          address:
                              member.address === '' ? null : member.address,
                          local: member.local,
                          isSelf: member.isSelf,
                          version:
                              member.version === undefined ||
                              member.version === ''
                                  ? null
                                  : member.version,
                          replicas: snapshot.replicas.filter(
                              (replica) => replica.nodeId === member.nodeId
                          ).length,
                      }))
                    : [],
                membersError,
                scope,
                overlay: overlay ?? null,
                guests: (guests?.admissions ?? []).map((guest) => ({
                    nodeId: guest.nodeId,
                    kind: guest.kind,
                    scope: guest.scope,
                    issuedAt: epochToIso(guest.issuedAt),
                    expiresAt:
                        guest.expiresAt === null
                            ? null
                            : epochToIso(guest.expiresAt),
                    issuer: guest.issuer,
                })),
                guestEvents: (guests?.events ?? []).map((event) => ({
                    at: epochToIso(event.at),
                    action: event.action,
                    subject: event.subject,
                    actor: event.actor,
                })),
                joinTokens: (tokens?.items ?? []).map((token) => ({
                    id: token.id,
                    status: token.status,
                    expiresAt: epochToIso(token.expiresAt),
                })),
                notChecked:
                    unread<FleetMembership['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    // ─── Reads: this node's Docker engine ───────────────────────────────────

    containers(query: {
        q?: string | undefined
        status?: string | undefined
        sort?: 'name' | 'status' | 'createdAt' | 'updatedAt' | undefined
        direction?: 'asc' | 'desc' | undefined
        limit?: number | undefined
        offset?: number | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'containers',
                docker.containers.list({
                    query: {
                        limit: query.limit ?? DEFAULT_PAGE,
                        offset: query.offset ?? 0,
                        sortBy: query.sort ?? 'updatedAt',
                        sortDirection: query.direction ?? 'desc',
                        filter: {
                            ...(query.q
                                ? {
                                      name: {
                                          operator: 'ilike' as const,
                                          value: query.q,
                                      },
                                  }
                                : {}),
                            ...(query.status
                                ? {
                                      status: {
                                          operator: 'eq' as const,
                                          value: query.status as
                                              | 'created'
                                              | 'running'
                                              | 'paused'
                                              | 'restarting'
                                              | 'exited'
                                              | 'dead'
                                              | 'unknown',
                                      },
                                  }
                                : {}),
                        },
                    },
                })
            )
            const attribution = yield* this.localAttribution()
            const allItems = (page?.data ?? []).map((container) =>
                toFleetContainer(container, attribution)
            )
            const items =
                query.nodeId === undefined
                    ? allItems
                    : allItems.filter((item) => item.nodeId === query.nodeId)
            const result: FleetContainers = {
                items,
                total:
                    query.nodeId === undefined
                        ? (page?.meta.total ?? null)
                        : items.length,
                notChecked:
                    unread<FleetContainers['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    containerLogs(containerId: string, tail: number | undefined) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const snapshot = yield* optional(
                sections,
                'logs',
                docker.containers.logs.list({
                    query: {
                        containerId,
                        ...(tail === undefined ? {} : { tail }),
                    },
                })
            )
            const result: FleetContainerLogs = {
                lines: (snapshot?.entries ?? []).map((entry) => ({
                    id: entry.id,
                    at: entry.timestamp,
                    stream: entry.stream,
                    level: entry.level,
                    text: entry.message,
                })),
                notChecked:
                    unread<FleetContainerLogs['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    images(query: {
        q?: string | undefined
        limit?: number | undefined
        offset?: number | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'images',
                docker.images.list({
                    query: {
                        limit: query.limit ?? DEFAULT_PAGE,
                        offset: query.offset ?? 0,
                        filter: query.q
                            ? {
                                  repository: {
                                      operator: 'ilike' as const,
                                      value: query.q,
                                  },
                              }
                            : {},
                    },
                })
            )
            const result: FleetImages = {
                items: (page?.data ?? []).map((image) => ({
                    id: image.id,
                    name:
                        image.registry === ''
                            ? image.repository
                            : `${image.registry}/${image.repository}`,
                    tag: image.tag,
                    digest: image.digest,
                    sizeBytes: image.sizeBytes,
                    createdAt: image.createdAt,
                    lastSeenAt: image.lastSeenAt,
                })),
                total: page?.meta.total ?? null,
                notChecked: unread<FleetImages['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    /**
     * One image's security scan as it runs (or the cached result the runtime replays).
     *
     * The runtime's event already carries the final summary and findings, so this maps the
     * event and forwards the stream. A refused or unavailable stream becomes one screen
     * event with `denied`/`notChecked` set: the panel must not draw an empty finding table
     * as if the image had been scanned clean.
     */
    imageScan(input: {
        imageId: string
        forceScan?: boolean | undefined
        maxCacheAgeMs?: number | undefined
        refreshIntervalMs?: number | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ScanClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            return yield* Effect.matchEffect(
                docker.images.security.scanning.stream({
                    query: {
                        imageId: input.imageId,
                        ...(input.forceScan === undefined
                            ? {}
                            : { forceScan: input.forceScan }),
                        ...(input.maxCacheAgeMs === undefined
                            ? {}
                            : { maxCacheAgeMs: input.maxCacheAgeMs }),
                        ...(input.refreshIntervalMs === undefined
                            ? {}
                            : { refreshIntervalMs: input.refreshIntervalMs }),
                    },
                }),
                {
                    onFailure: (error) =>
                        Effect.succeed(
                            Stream.make(scanUnavailable(input.imageId, error))
                        ),
                    onSuccess: (events) =>
                        Effect.succeed(
                            Stream.fromAsyncIterable(
                                toAsyncIteratorFromObservable(events),
                                (error) => error
                            ).pipe(
                                Stream.map(toFleetImageScanEvent),
                                Stream.catch((error) =>
                                    Stream.make(
                                        scanUnavailable(input.imageId, error)
                                    )
                                )
                            )
                        ),
                }
            )
        })
    }

    /**
     * The runtime's stored scans for one image, newest first.
     *
     * The runtime owns the rows; this read composes them into the panel's vocabulary. A failed
     * read is `notChecked.scan` with no rows: the history table says "not checked", never "no
     * scans", and the live stream keeps its own state.
     */
    imageScanHistory(input: {
        imageId: string
        limit?: number | undefined
        cursor?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'scan',
                docker.images.security.scanning.history({
                    query: {
                        imageId: input.imageId,
                        ...(input.limit === undefined
                            ? {}
                            : { limit: input.limit }),
                        ...(input.cursor === undefined
                            ? {}
                            : { cursor: input.cursor }),
                    },
                })
            )
            const result: FleetImageScanHistory = {
                items: (page?.items ?? []).map(toFleetImageScanHistoryEntry),
                nextCursor: page?.nextCursor ?? null,
                notChecked:
                    unread<FleetImageScanHistory['notChecked'][number]>(
                        sections
                    ),
                generatedAt: now(),
            }
            return result
        })
    }

    volumes(query: {
        q?: string | undefined
        limit?: number | undefined
        offset?: number | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            // The list is mesh-merged; a remove acts on the console node's engine. Resolve
            // the action target once and describe it on every row instead of dropping rows.
            const localNodeId = yield* this.localNodeId()
            const localNodeName = yield* this.localNodeName(localNodeId)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'volumes',
                docker.volumes.list({
                    query: {
                        limit: query.limit ?? DEFAULT_PAGE,
                        offset: query.offset ?? 0,
                        filter: query.q
                            ? {
                                  name: {
                                      operator: 'ilike' as const,
                                      value: query.q,
                                  },
                              }
                            : {},
                    },
                })
            )
            const mapped = (page?.data ?? []).map((volume) => {
                const usedBy = volume.usedByContainerIds.length
                const blockedReason =
                    localNodeId === null
                        ? 'This console cannot resolve the node its Docker engine belongs to.'
                        : usedBy > 0
                          ? `This volume is in use by ${String(usedBy)} container(s).`
                          : null
                return {
                    id: volume.id,
                    name: volume.name,
                    driver: volume.driver,
                    mountpoint: volume.mountpoint,
                    sizeBytes: volume.sizeBytes,
                    usedBy,
                    createdAt: volume.createdAt,
                    nodeId: localNodeId,
                    nodeName: localNodeName,
                    removable: blockedReason === null,
                    removeBlockedReason: blockedReason,
                }
            })
            const items =
                query.nodeId === undefined
                    ? mapped
                    : mapped.filter((item) => item.nodeId === query.nodeId)
            const result: FleetVolumes = {
                items,
                total:
                    query.nodeId === undefined
                        ? (page?.meta.total ?? null)
                        : items.length,
                notChecked:
                    unread<FleetVolumes['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    activity(query: {
        limit?: number | undefined
        offset?: number | undefined
        status?:
            'queued' | 'running' | 'completed' | 'error' | 'info' | undefined
        source?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'activity',
                docker.runtime.activity.list({
                    query: {
                        limit: query.limit ?? 100,
                        offset: query.offset ?? 0,
                        sortBy: 'occurredAt' as const,
                        sortDirection: 'desc' as const,
                        filter: {
                            ...(query.status
                                ? {
                                      status: {
                                          operator: 'eq' as const,
                                          value: query.status,
                                      },
                                  }
                                : {}),
                            ...(query.source
                                ? {
                                      source: {
                                          operator: 'eq' as const,
                                          value: query.source as
                                              | 'container'
                                              | 'image'
                                              | 'volume'
                                              | 'network'
                                              | 'daemon'
                                              | 'service'
                                              | 'node'
                                              | 'task'
                                              | 'secret'
                                              | 'config'
                                              | 'builder'
                                              | 'unknown',
                                      },
                                  }
                                : {}),
                        },
                    },
                })
            )
            const result: FleetActivity = {
                items: (page?.data ?? []).map(toFleetActivityItem),
                total: page?.meta.total ?? null,
                notChecked:
                    unread<FleetActivity['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    /**
     * Follow the engine's activity feed.
     *
     * The runtime already projects Docker's own event stream into activities and serves it as
     * an observable (`runtime.activityStream`). This forwards THAT stream: the engine is the
     * source, there is no interval read and therefore no between-samples blind spot. The
     * projected rows are mapped once by the same pure mapper the page read uses, and the
     * screen's status filter is applied to the mapped item (the runtime stream filters by
     * source/action, which is what it knows before projection).
     */
    activityStream(query: {
        status?:
            'queued' | 'running' | 'completed' | 'error' | 'info' | undefined
        source?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const events = yield* docker.runtime.activityStream({
                query: {
                    ...(query.source === undefined
                        ? {}
                        : { source: query.source }),
                },
            })

            const mapped = Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(Stream.map(toFleetActivityItem))

            return query.status === undefined
                ? mapped
                : mapped.pipe(
                      Stream.filter((item) => item.status === query.status)
                  )
        })
    }

    // ─── Reads: swarm workload (services, tasks, networks, events) ──────────

    swarmServices() {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const sections: Section[] = []
            const [services, tasks, nodes] = yield* Effect.all(
                [
                    optional(sections, 'services', cluster.listServices({})),
                    optional(
                        sections,
                        'tasks',
                        cluster.listTasks({ query: {} })
                    ),
                    optional(
                        sections,
                        'nodes',
                        cluster.listNodes({ includeDown: true })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const result: FleetSwarmServices = {
                items: buildFleetSwarmServices({
                    services: services ?? [],
                    tasks,
                    nodes,
                }),
                notChecked:
                    unread<FleetSwarmServices['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    swarmService(serviceName: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const [services, nodes] = yield* Effect.all(
                [
                    optional(sections, 'services', cluster.listServices({})),
                    optional(
                        sections,
                        'nodes',
                        cluster.listNodes({ includeDown: true })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const found =
                (services ?? []).find(
                    (service) => service.name === serviceName
                ) ?? null

            let tasks: readonly SwarmTaskSource[] | null = null
            if (found !== null) {
                tasks = yield* optional(
                    sections,
                    'tasks',
                    cluster.listTasks({
                        query: { serviceId: found.id },
                    })
                )
            }
            const taskList = tasks ?? []

            // A stopped task's container may be gone; only the live ones carry output worth
            // fetching, and five of them is already more lines than one pane shows.
            const containerIds = taskList
                .flatMap((task) =>
                    task.containerId != null &&
                    task.containerId !== '' &&
                    task.state !== 'complete' &&
                    task.state !== 'failed' &&
                    task.state !== 'shutdown' &&
                    task.state !== 'rejected'
                        ? [task.containerId]
                        : []
                )
                .slice(0, 5)
            const logPages = yield* Effect.all(
                containerIds.map((containerId) =>
                    optional(
                        sections,
                        'logs',
                        docker.containers.logs.list({
                            query: { containerId, tail: 200 },
                        })
                    )
                ),
                { concurrency: 3 }
            )
            const logs: FleetSwarmServiceDetail['logs'] = logPages
                .flatMap((page, index) =>
                    (page?.entries ?? []).map((entry) => ({
                        id: `${containerIds[index] ?? ''}:${entry.id}`,
                        at: entry.timestamp,
                        stream: entry.stream,
                        level: entry.level,
                        text: entry.message,
                    }))
                )
                .sort((a, b) => a.at.localeCompare(b.at))
                .slice(-500)

            const built = buildFleetSwarmServices({
                services: found === null ? [] : [found],
                tasks,
                nodes,
            })
            const result: FleetSwarmServiceDetail = {
                service: built[0] ?? null,
                tasks: buildFleetSwarmTasks(taskList, nodes),
                logs,
                notChecked:
                    unread<FleetSwarmServiceDetail['notChecked'][number]>(
                        sections
                    ),
                generatedAt: now(),
            }
            return result
        })
    }

    swarmNetworks(query: {
        limit?: number | undefined
        offset?: number | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const [page, containers] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'networks',
                        docker.networks.list({
                            query: {
                                limit: query.limit ?? 200,
                                offset: query.offset ?? 0,
                                sortBy: 'name',
                                sortDirection: 'asc',
                            },
                        })
                    ),
                    optional(
                        sections,
                        'containers',
                        docker.containers.list({
                            query: {
                                limit: 500,
                                offset: 0,
                                sortBy: 'name',
                                sortDirection: 'asc',
                            },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const names = new Map(
                (containers?.data ?? []).map((container) => [
                    container.id,
                    container.name,
                ])
            )
            const attribution = yield* this.localAttribution()
            const allItems = (page?.data ?? []).map((network) =>
                toFleetNetwork(network, names, attribution)
            )
            const items =
                query.nodeId === undefined
                    ? allItems
                    : allItems.filter((item) => item.nodeId === query.nodeId)
            const result: FleetNetworks = {
                items,
                total:
                    query.nodeId === undefined
                        ? (page?.meta.total ?? null)
                        : items.length,
                notChecked:
                    unread<FleetNetworks['notChecked'][number]>(sections),
                generatedAt: now(),
            }
            return result
        })
    }

    /**
     * Fleet-wide persisted engine events (`docker_runtime_activities`, runtime-event rows).
     * A failed database read degrades honestly: empty with `notChecked: ['events']`, never rows.
     */
    swarmEvents(query: {
        q?: string | undefined
        limit?: number | undefined
        offset?: number | undefined
        sources?: readonly DockerRuntimeEventSource[] | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const repository = yield* FleetOpsRepository
            const clients = yield* FleetClientsPort
            const page = yield* repository
                .listSwarmEvents({
                    limit: query.limit ?? 100,
                    offset: query.offset ?? 0,
                    ...(query.sources === undefined
                        ? {}
                        : { sources: query.sources }),
                    ...(query.q === undefined ? {} : { q: query.q }),
                    ...(query.nodeId === undefined
                        ? {}
                        : { nodeId: query.nodeId }),
                })
                .pipe(Effect.catch(() => Effect.succeed(null)))
            let nodes: readonly NodeMeta[] | null = null
            if (page !== null && page.items.length > 0) {
                nodes = yield* clients
                    .effectFor('fleet', clusterContract)
                    .listNodes({ includeDown: true })
                    .pipe(Effect.catch(() => Effect.succeed(null)))
            }
            const result: FleetEngineEvents = {
                items: (page?.items ?? []).map((row) =>
                    toFleetEngineEvent(row, nodes)
                ),
                total: page?.total ?? null,
                notChecked: page === null ? ['events'] : [],
                generatedAt: now(),
            }
            return result
        })
    }

    /** Persisted task history from the fleet service, node-annotated best-effort. */
    tasks(query: {
        q?: string | undefined
        limit?: number | undefined
        offset?: number | undefined
        nodeId?: string | undefined
        serviceId?: string | undefined
        taskId?: string | undefined
        state?: string | undefined
        eventKind?: 'observed' | 'state-change' | undefined
        since?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const [page, nodes] = yield* Effect.all(
                [
                    cluster.listTaskHistory({
                        query: {
                            ...(query.q === undefined || query.q.trim() === ''
                                ? {}
                                : { q: query.q.trim() }),
                            ...(query.limit === undefined
                                ? {}
                                : { limit: query.limit }),
                            ...(query.offset === undefined
                                ? {}
                                : { offset: query.offset }),
                            ...(query.nodeId === undefined
                                ? {}
                                : { nodeId: query.nodeId }),
                            ...(query.serviceId === undefined
                                ? {}
                                : { serviceId: query.serviceId }),
                            ...(query.taskId === undefined
                                ? {}
                                : { taskId: query.taskId }),
                            ...(query.state === undefined
                                ? {}
                                : { state: query.state }),
                            ...(query.eventKind === undefined
                                ? {}
                                : { eventKind: query.eventKind }),
                            ...(query.since === undefined
                                ? {}
                                : { since: query.since }),
                        },
                    }),
                    cluster
                        .listNodes({ includeDown: true })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const result: FleetTasks = {
                items: page.items.map((item) =>
                    toFleetTaskHistoryItem(item, nodes)
                ),
                total: page.total,
                limit: page.limit,
                offset: page.offset,
                generatedAt: now(),
            }
            return result
        })
    }

    /** Persisted service operation provenance from the fleet service. */
    serviceProvenance(query: {
        q?: string | undefined
        limit?: number | undefined
        offset?: number | undefined
        serviceId?: string | undefined
        action?: string | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const [page, nodes] = yield* Effect.all(
                [
                    cluster.listServiceOperations({
                        query: {
                            ...(query.limit === undefined
                                ? {}
                                : { limit: query.limit }),
                            ...(query.offset === undefined
                                ? {}
                                : { offset: query.offset }),
                            ...(query.serviceId === undefined
                                ? {}
                                : { serviceId: query.serviceId }),
                            ...(query.action === undefined
                                ? {}
                                : { action: query.action }),
                            ...(query.nodeId === undefined
                                ? {}
                                : { nodeId: query.nodeId }),
                        },
                    }),
                    cluster
                        .listNodes({ includeDown: true })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const result: FleetServiceProvenance = {
                items: page.items.map((item) =>
                    toFleetServiceOperation(item, nodes)
                ),
                total: page.total,
                limit: page.limit,
                offset: page.offset,
                generatedAt: now(),
            }
            return result
        })
    }

    // ─── Persisted policies and scan lifecycle ──────────────────────────────

    eventRetention() {
        return Effect.gen(function* () {
            const repository = yield* FleetOpsRepository
            const record = yield* repository.readEventRetentionPolicy()
            return toFleetEventRetention(record)
        })
    }

    updateEventRetention(input: { retentionDays: number }) {
        return Effect.gen(function* () {
            const actor = yield* Effect.serviceOption(CurrentActor)
            const updatedBy = Option.isSome(actor) ? actor.value.id : null
            const repository = yield* FleetOpsRepository
            const record = yield* repository.upsertEventRetentionPolicy({
                retentionDays: input.retentionDays,
                updatedBy,
            })
            return toFleetEventRetention(record)
        })
    }

    imageScanPolicy() {
        return Effect.gen(function* () {
            const repository = yield* FleetOpsRepository
            const record = yield* repository.readImageScanPolicy()
            return toFleetImageScanPolicy(record)
        })
    }

    updateImageScanPolicy(input: {
        rescanEnabled: boolean
        rescanMaxAgeHours: number
        historyRetentionDays: number
        historyMaxEntriesPerImage: number
    }) {
        return Effect.gen(function* () {
            const actor = yield* Effect.serviceOption(CurrentActor)
            const updatedBy = Option.isSome(actor) ? actor.value.id : null
            const repository = yield* FleetOpsRepository
            const record = yield* repository
                .upsertImageScanPolicy({ ...input, updatedBy })
                .pipe(
                    Effect.catchIf(isImageScanTablesUnavailable, (error) =>
                        Effect.fail(
                            imageScanUnavailableOrpcError(
                                'scan-tables',
                                error.reason
                            )
                        )
                    )
                )
            return toFleetImageScanPolicy(record)
        })
    }

    imageScanRollup() {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* FleetOpsRepository
            const source = yield* repository
                .imageScanRollupData()
                .pipe(
                    Effect.catchIf(isImageScanTablesUnavailable, (error) =>
                        Effect.fail(
                            imageScanUnavailableOrpcError(
                                'scan-tables',
                                error.reason
                            )
                        )
                    )
                )
            const nowMs = this.now()
            return buildFleetImageScanRollup({
                generatedAt: new Date(nowMs).toISOString(),
                policy: toFleetImageScanPolicy(source.policy),
                lifecycle: source.lifecycle,
                scans: source.scans,
                now: nowMs,
            })
        })
    }

    // ─── Mutations: the fleet service validates and enforces ────────────────

    /**
     * The evacuation reconciler's configuration and last sweep.
     *
     * The fleet service owns the grace period, the target-node decision and the
     * per-service reasons; the BFF forwards the shape so an operator sees exactly
     * what the reconciler recorded.
     */
    nodeEvacuation() {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            return yield* cluster.getNodeEvacuationStatus({})
        })
    }

    /** Run one sweep now; the fleet service applies the same policy and audit. */
    triggerNodeEvacuation(input: ClusterTriggerNodeEvacuationInput) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            return yield* cluster.triggerNodeEvacuation(input)
        })
    }

    /**
     * Plan a cross-region failover (or a refusal) and ledger the decision.
     *
     * The fleet service derives the placement and writes the row; the BFF
     * forwards the caller's credentials and the exact input. Nothing moves.
     */
    planRegionFailover(input: PlanRegionFailoverInput) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            return yield* cluster.planRegionFailover(input)
        })
    }

    /** The failover decision ledger, newest first, optionally scoped to an environment. */
    listRegionFailoverDecisions(environmentId?: string, limit?: number) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            return yield* cluster.listRegionFailoverDecisions({
                query: {
                    ...(environmentId === undefined ? {} : { environmentId }),
                    ...(limit === undefined ? {} : { limit }),
                },
            })
        })
    }

    changeNode(nodeId: string, action: FleetNodeAction) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const params = { nodeId }
            const failedSteps: string[] = []
            switch (action) {
                // Lifecycle is preview-first now (D01): the bare engine call is
                // refused so no caller can change scheduling without the
                // consequence preview and its confirm token. Promote, demote
                // and remove keep their direct behaviour below.
                case 'drain':
                case 'pause':
                case 'activate':
                    return yield* Effect.fail(
                        standardErrorActions.BAD_REQUEST(
                            `"${action}" needs a preview first: preview the lifecycle change, show its consequences, then apply it with the confirm token the preview issued.`
                        )
                    )
                case 'promote':
                    yield* cluster.promoteNode({ params })
                    break
                case 'demote':
                    yield* cluster.demoteNode({ params })
                    break
                case 'remove': {
                    const removal = yield* cluster.removeNode({
                        params,
                        body: {},
                    })
                    for (const stage of removal.stages) {
                        if (stage.status === 'failed')
                            failedSteps.push(stage.step)
                    }
                    if (!removal.removed && failedSteps.length === 0)
                        failedSteps.push('node-remove')
                    break
                }
            }
            const result: FleetChangeNodeResult = {
                nodeId,
                action,
                failedSteps,
            }
            return result
        })
    }

    /**
     * The consequence preview for a lifecycle action, computed by the fleet
     * service. The BFF forwards credentials and changes nothing itself; the
     * preview's confirm token goes back to the caller verbatim.
     */
    previewNodeLifecycle(
        nodeId: string,
        action: FleetNodeLifecycleAction
    ): Effect.Effect<FleetNodeLifecyclePreview, unknown, FleetClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const preview = yield* nodes.previewNodeLifecycle({
                nodeId,
                action,
            })
            return preview.body
        })
    }

    /** Apply a previewed lifecycle action with its single-use confirm token. */
    applyNodeLifecycle(
        nodeId: string,
        action: FleetNodeLifecycleAction,
        confirmToken: string
    ): Effect.Effect<FleetNodeLifecycleApplyResult, unknown, FleetClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const applied = yield* nodes.applyNodeLifecycle({
                nodeId,
                action,
                confirmToken,
            })
            return applied.body
        })
    }

    updateNode(input: {
        nodeId: string
        platformRole?: 'both' | 'control' | 'worker' | undefined
        ingress?: boolean | undefined
        labels?: Record<string, string | null> | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const nodes = clients.effectFor('fleet', nodesContract)

            // Labels first: this procedure validates the DNS-ish key, the
            // reserved keys and duplicates, and answers from the engine's
            // read-back. A refusal therefore happens before the role changes.
            if (
                input.labels !== undefined &&
                Object.keys(input.labels).length > 0
            ) {
                yield* nodes.setNodeLabels({
                    nodeId: input.nodeId,
                    labels: Object.entries(input.labels).map(
                        ([key, value]) => ({ key, value })
                    ),
                })
            }
            if (
                input.platformRole !== undefined ||
                input.ingress !== undefined
            ) {
                yield* cluster.updateNode({
                    params: { nodeId: input.nodeId },
                    body: {
                        ...(input.platformRole === undefined
                            ? {}
                            : { platformRole: input.platformRole }),
                        ...(input.ingress === undefined
                            ? {}
                            : { ingress: input.ingress }),
                    },
                })
            }
            return { ok: true }
        })
    }

    setCapacity(input: {
        serverNodeId: string
        maxCpuMillicores: number | null
        maxMemoryMb: number | null
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            yield* nodes.setServerCapacity(input)
            return { ok: true }
        })
    }

    saveAllocation(input: {
        serverNodeId: string
        mode: 'dedicated_full' | 'dedicated_slice' | 'shared_slice'
        cpuMillicores: number
        memoryMb: number
        maxServices: number | null
        isEnabled: boolean
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            yield* nodes.upsertAllocation({
                serverNodeId: input.serverNodeId,
                allocationMode: input.mode,
                cpuMillicores: input.cpuMillicores,
                memoryMb: input.memoryMb,
                maxServices: input.maxServices,
                isEnabled: input.isEnabled,
            })
            return { ok: true }
        })
    }

    deleteAllocation(serverNodeId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            const result = yield* nodes.deleteAllocation({
                serverNodeId,
            })
            return { ok: result.body.deleted }
        })
    }

    resolveAdmission(input: {
        requestId: string
        decision: 'approved' | 'rejected'
        reviewerNote?: string | null | undefined
        nodeId?: string | null | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const nodes = clients.effectFor('fleet', nodesContract)
            yield* nodes.resolveAdmissionRequest({
                requestId: input.requestId,
                decision: input.decision,
                ...(input.reviewerNote === undefined
                    ? {}
                    : { reviewerNote: input.reviewerNote }),
                ...(input.nodeId === undefined
                    ? {}
                    : { decisionServerNodeId: input.nodeId }),
            })
            return { ok: true }
        })
    }

    issueJoinToken(input: {
        ttlMinutes?: number | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const mesh = clients.effectFor('fleet', meshContract)
            const issued = yield* mesh.issueJoinToken({
                ttlMs: (input.ttlMinutes ?? 15) * 60 * 1000,
                ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
            })
            return {
                token: issued.token,
                expiresAt: epochToIso(issued.expiresAt),
            }
        })
    }

    revokeJoinToken(id: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const mesh = clients.effectFor('fleet', meshContract)
            const result = yield* mesh.revokeJoinToken({ params: { id } })
            return { ok: result.revoked }
        })
    }

    issueGuest(input: {
        ttlMinutes?: number | undefined
        nodeId?: string | undefined
        scope?: string[] | undefined
    }) {
        return Effect.gen(function* () {
            // The contract already bounds this; the guard keeps a direct caller (or a
            // future contract drift) from silently clamping or overrunning the node-agent's
            // 60-minute roster/token cap before the mesh is asked.
            if (
                input.ttlMinutes !== undefined &&
                (input.ttlMinutes < 1 || input.ttlMinutes > 60)
            ) {
                return yield* Effect.fail(
                    standardErrorActions.BAD_REQUEST(
                        'A guest admission lasts between 1 and 60 minutes.'
                    )
                )
            }
            const clients = yield* FleetClientsPort
            const mesh = clients.effectFor('fleet', meshContract)
            const issued = yield* mesh.issueAdmission({
                ttlMs: (input.ttlMinutes ?? 60) * 60_000,
                scope: input.scope ?? [],
                ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
            })
            return {
                token: issued.token,
                expiresAt: epochToIso(issued.expiresAt),
            }
        })
    }

    revokeGuest(nodeId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const mesh = clients.effectFor('fleet', meshContract)
            yield* mesh.revokeAdmission({ nodeId })
            return { ok: true }
        })
    }

    retryOverlay() {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const mesh = clients.effectFor('fleet', meshContract)
            const outcome = yield* mesh.retryOverlayAdmission({})
            return { ok: outcome.admitted }
        })
    }

    containerAction(containerId: string, action: FleetContainerAction) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            yield* docker.containers.actions.run({
                containerId,
                action,
            })
            return { ok: true }
        })
    }

    removeVolume(nodeId: string, name: string, createdAt: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertNodeTarget(nodeId)
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            yield* cluster.removeVolume({ name, createdAt })
            return { nodeId, name, removed: true as const }
        })
    }

    pullImage(nodeId: string, reference: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertNodeTarget(nodeId)
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const answer = yield* cluster.pullImage({ reference })
            return {
                ...answer,
                nodeId,
                // A pull is storage on a node, not a release. No sealed policy and
                // no scanner exist for this path, so the answer says "skipped"
                // rather than letting the caller read a pull as a gated image.
                securityScan: {
                    status: 'skipped' as const,
                    reason: 'A manual node pull does not run the release image scan. Deploy the image through a release to gate it on vulnerabilities.',
                },
            }
        })
    }

    pruneImages(nodeId: string, all: boolean | undefined) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertNodeTarget(nodeId)
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const pruned = yield* cluster.pruneImages({
                all: all ?? false,
            })
            const result: FleetPruneImagesResult = {
                nodeId,
                reclaimedBytes: pruned.reclaimedBytes,
                deleted: pruned.deleted.length,
            }
            return result
        })
    }

    scaleSwarmService(serviceId: string, replicas: number) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const scaled = yield* cluster.scaleService({
                params: { serviceId },
                body: { replicas },
            })
            const result: FleetScaleSwarmServiceResult = scaled
            return result
        })
    }

    removeSwarmService(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const removed = yield* cluster.removeService({
                // `id` is the entity param the standard `.delete()` builder
                // adds; the route is keyed by `serviceId`.
                params: { id: serviceId, serviceId },
            })
            const result: FleetRemoveSwarmServiceResult = removed
            return result
        })
    }

    rollbackSwarmService(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const rolledBack = yield* cluster.rollbackService({
                params: { serviceId },
            })
            const result: FleetRollbackSwarmServiceResult = rolledBack
            return result
        })
    }

    forceUpdateSwarmService(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const updated = yield* cluster.forceUpdateService({ serviceId })
            const result: FleetForceUpdateSwarmServiceResult = {
                serviceId: updated.serviceId,
                forceUpdate: updated.forceUpdate,
            }
            return result
        })
    }
}

export type FleetServiceShape = FleetServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class FleetService extends Context.Service<
    FleetService,
    FleetServiceShape
>()('bff/FleetService') {
    static readonly live = FleetServiceImpl
}
