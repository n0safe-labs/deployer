import { ERROR_MESSAGE, type Scenario } from '../scenario'

import { daysAgo, minutesAgo, type FixtureMap } from './types'

export const NODE_A = '0190a000-0000-7000-8000-00000000000a'
export const NODE_B = '0190a000-0000-7000-8000-00000000000b'
export const NODE_C = '0190a000-0000-7000-8000-00000000000c'

export const fleetServer = (over: Record<string, unknown> = {}) => ({
    nodeId: NODE_A,
    swarmNodeId: 'swarm-a',
    serverUrl: 'https://alpha.example.test',
    displayName: 'alpha',
    status: 'active',
    healthy: true,
    lastSeenAt: minutesAgo(1),
    maxCpuMillicores: 4000,
    maxMemoryMb: 8192,
    metrics: {
        cpuUsage: 0.25,
        memoryUsage: 0.5,
        cpuMillicores: 4000,
        memoryTotalMb: 8192,
        memoryUsedMb: 4096,
        runningContainers: 2,
        reportedAt: minutesAgo(1),
    },
    allocationSummary: { services: 2, cpuMillicores: 1000, memoryMb: 2048 },
    ...over,
})

export const fleetServers = {
    items: [
        fleetServer(),
        fleetServer({
            nodeId: NODE_B,
            swarmNodeId: 'swarm-b',
            serverUrl: 'https://bravo.example.test',
            displayName: 'bravo',
            lastSeenAt: minutesAgo(2),
        }),
        fleetServer({
            nodeId: NODE_C,
            swarmNodeId: 'swarm-c',
            serverUrl: 'https://charlie.example.test',
            displayName: null,
            lastSeenAt: daysAgo(5),
            metrics: null,
        }),
    ],
}

export const allocation = (over: Record<string, unknown> = {}) => ({
    id: '0190a000-0000-7000-8000-0000000000a1',
    serverNodeId: NODE_A,
    serverUrl: 'https://alpha.example.test',
    allocationMode: 'shared_slice',
    cpuMillicores: 1000,
    memoryMb: 2048,
    maxServices: 4,
    isEnabled: true,
    updatedAt: minutesAgo(30),
    ...over,
})

export const admissionRequest = {
    id: '0190a000-0000-7000-8000-0000000000b1',
    status: 'pending',
    requestedServerNodeId: NODE_A,
    decisionServerNodeId: null,
    requestedCpuMillicores: 500,
    requestedMemoryMb: 512,
    requestedServices: 1,
    requesterUserId: 'user-1',
    requesterNote: 'staging api',
    reviewedByUserId: null,
    reviewerNote: null,
    reviewedAt: null,
    createdAt: minutesAgo(10),
    updatedAt: minutesAgo(10),
}

export const meshNodeState = (over: Record<string, unknown> = {}) => ({
    nodeId: NODE_A,
    address: 'agent-a:7000',
    local: true,
    ...over,
})

export const meshState = (nodes: unknown[] = [meshNodeState()]) => ({
    generatedAt: minutesAgo(1),
    nodes,
    replicas: [],
})

export const meshNodeConfig = {
    nodeId: NODE_A,
    strategy: 'local',
    meshUrlsSnapshot: [],
    databaseUrl: 'postgres://postgres@db:5432/deployer',
    configuredAt: minutesAgo(600),
    updatedAt: minutesAgo(600),
    region: 'eu-west',
    roles: ['edge'],
    version: '3.0.0',
    routingMode: 'balanced',
    consistencyMode: 'ap',
    lifecycleState: 'healthy',
    startedAt: minutesAgo(600),
    lastSeenAt: minutesAgo(1),
}

/** `useMeshSseState()` is not a query: it returns `{ status, lastError, state }`. */
function sseState(state: Scenario) {
    switch (state) {
        case 'loading':
            return { status: 'connecting', lastError: null, state: null }
        case 'error':
            return { status: 'error', lastError: ERROR_MESSAGE, state: null }
        case 'empty':
            return {
                status: 'connected',
                lastError: null,
                state: meshState([]),
            }
        case 'populated':
            return {
                status: 'connected',
                lastError: null,
                state: meshState([
                    meshNodeState(),
                    meshNodeState({
                        nodeId: NODE_B,
                        address: 'agent-b:7000',
                        local: false,
                    }),
                ]),
            }
    }
}

export const fleetFixtures: FixtureMap = {
    useFleetServers: { empty: { items: [] }, populated: fleetServers },
    // The suspense variant returns the same data; a stub is not a promise, so a
    // view rendered outside a Suspense boundary still sees it synchronously.
    useFleetServersSuspense: { empty: { items: [] }, populated: fleetServers },
    useFleetMetricsHistory: {
        empty: { nodeId: NODE_A, windowMinutes: 60, points: [] },
        populated: {
            nodeId: NODE_A,
            windowMinutes: 60,
            points: [
                { at: minutesAgo(3), cpuUsage: 0.18, memoryUsage: 0.42 },
                // A bucket with no sample: the chart breaks its line here.
                { at: minutesAgo(2), cpuUsage: null, memoryUsage: null },
                { at: minutesAgo(1), cpuUsage: 0.25, memoryUsage: 0.5 },
            ],
        },
    },
    useFleetAllocations: {
        empty: { items: [] },
        populated: {
            items: [
                allocation(),
                allocation({
                    id: '0190a000-0000-7000-8000-0000000000a2',
                    serverNodeId: NODE_B,
                }),
            ],
        },
    },
    useFleetAdmissionRequests: {
        empty: { items: [] },
        populated: { items: [admissionRequest] },
    },
    useMeshLocalNode: { empty: undefined, populated: meshNodeState() },
    useMeshNodeConfig: { empty: undefined, populated: meshNodeConfig },
    useMeshSseState: { empty: undefined, raw: sseState },
}
