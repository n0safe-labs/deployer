import { readFileSync } from 'node:fs'
import path from 'node:path'

import { oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import {
    cloudContract,
    clusterContract,
    eventSyncContract,
    fleetAppInstanceInternalContract,
    fleetInternalContract,
    fleetInternalReadsContract,
    fleetWorkerTasksContract,
    gitProvidersContract,
    ingressContract,
    meshContract,
    meshEnrollmentContract,
    nodesContract,
    platformContract,
    previewsContract,
    providerSchemaContract,
    providersContract,
    reachabilityContract,
    secretContract,
    statusChecksContract,
} from '@deployer/fleet-contracts'
import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The fleet service serves its contract — every procedure, and nothing else.
 *
 * See `apps/api/tier/project/src/contract-surface.spec.ts` for why the contract is
 * composed here and why the gap list shrinks in both directions.
 */
const contract = oc.router({
    cloud: cloudContract,
    cluster: clusterContract,
    gitProviders: gitProvidersContract,
    ingress: ingressContract,
    nodes: nodesContract,
    platform: platformContract,
    providerSchema: providerSchemaContract,
    providers: providersContract,
    reachability: reachabilityContract,
    mesh: meshContract,
    // The join handshake a node without a session calls; served by this service.
    meshEnrollment: meshEnrollmentContract,
    // The peer-only deployment-rule import; served by this service, never public.
    fleetInternal: fleetInternalContract,
    // Peer-only bounded reads; served by this service, never public.
    fleetInternalReads: fleetInternalReadsContract,
    // Peer-only app-instance lifecycle; served by this service, never public.
    fleetAppInstancesInternal: fleetAppInstanceInternalContract,
    // One-shot worker task surface; system-actor only, never public.
    workerTasks: fleetWorkerTasksContract,
    previews: previewsContract,
    secrets: secretContract,
    statusChecks: statusChecksContract,
    events: eventSyncContract,
})

/**
 * Procedures the contract promises and this service does not implement yet.
 *
 * `mesh.ping` and the event streams are the node-agent's surface: the mesh view reads the
 * agent, and these two groups have no fleet handler. The `events` namespace is declared
 * but mounted nowhere. Both are tracked in the roadmap rather than implemented here.
 */
/**
 * Procedures this service does not implement.
 *
 * Empty on purpose: the event-sync namespace is served by `modules/events`, and
 * the mesh procedures are served by the shared `MeshController`, which
 * `MeshCoreModule` mounts in this app (the route scan below includes it).
 */
const KNOWN_GAPS: readonly string[] = []

const controllers = Object.values(
    import.meta.glob<Record<string, unknown>>('./**/*.controller.ts', {
        eager: true,
    })
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

/**
 * Routes served by the SHARED controllers this app mounts.
 *
 * `MeshCoreModule` (imported by `app.module.ts`) declares `MeshController`, so
 * its eight procedures answer here even though the file lives outside this app.
 * Parsed textually: importing it from a fleet test would resolve `@/` against
 * the fleet tsconfig.
 */
const sharedServedNames = new Set(
    [
        ...readFileSync(
            path.join(
                import.meta.dirname,
                '../../../../api/shared/src/core/modules/mesh/controllers/mesh.controller.ts'
            ),
            'utf8'
        ).matchAll(/@Implement\(\s*meshContract\.(\w+)\s*\)/g),
    ].map((match) => match[1])
)

const served = new Set(collectControllerRoutes(controllers).map(routeKey))
const promised = new Map(
    collectContractRoutes(contract).map((route) => [
        routeKey(route),
        route.name,
    ])
)

describe('the fleet service contract surface', () => {
    it('really walked both sides', () => {
        expect(controllers.length).toBeGreaterThan(10)
        expect(promised.size).toBeGreaterThan(100)
    })

    it('implements every contracted procedure, except the listed gaps', () => {
        const missing = [...promised]
            .filter(
                ([key, name]) =>
                    !served.has(key) &&
                    !sharedServedNames.has(name.split('.').pop())
            )
            .map(([key, name]) => `${key} (${name})`)
            .sort()

        expect(
            missing,
            'a contracted procedure with no @Implement answers 404'
        ).toEqual([...KNOWN_GAPS].sort())
    })

    it('serves no route the contract does not declare', () => {
        const extra = [...served].filter((key) => !promised.has(key)).sort()

        expect(
            extra,
            'a served route the contract dropped: its client can no longer reach it'
        ).toEqual([])
    })
})
