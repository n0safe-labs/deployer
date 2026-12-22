import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import {
    acmeHttp01Contract,
    cloudContract,
    clusterContract,
    buildMembersContract,
    clusterSetupContract,
    drReplicationContract,
    driftReconciliationContract,
    failoverExecutionContract,
    nodeTelemetryContract,
    registryMutationsContract,
    eventSyncContract,
    gitProvidersContract,
    ingressContract,
    islandModeContract,
    meshContract,
    meshEnrollmentContract,
    nodesContract,
    platformContract,
    previewsContract,
    providerSchemaContract,
    providersContract,
    reachabilityContract,
    safeFaultDrillsContract,
    schemaCompatibilityContract,
    secretContract,
    statusChecksContract,
} from '@deployer/fleet-contracts'
import { previewProtectionBindingsContract } from '@deployer/fleet-contracts/modules/previews/protection'
import { fleetDomainAppContract } from '@deployer/runtime-app-contracts'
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
    previews: previewsContract,
    secrets: secretContract,
    statusChecks: statusChecksContract,
    events: eventSyncContract,
    previewProtection: previewProtectionBindingsContract,
    runtimeAppDomain: fleetDomainAppContract,
    failoverExecution: failoverExecutionContract,
    nodeTelemetry: nodeTelemetryContract,
    registryMutations: registryMutationsContract,
    acmeHttp01: acmeHttp01Contract,
    clusterSetup: clusterSetupContract,
    schemaCompatibility: schemaCompatibilityContract,
    safeFaultDrills: safeFaultDrillsContract,
    driftReconciliation: driftReconciliationContract,
    drReplication: drReplicationContract,
    islandMode: islandModeContract,
    buildMembers: buildMembersContract,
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

/** Public raw routes served outside the oRPC contract. */
const KNOWN_UNCONTRACTED: readonly string[] = [
    // H09: ACME HTTP-01 challenge handler (external CA fetches token path).
    'GET /.well-known/acme-challenge/{}',
]

const controllerFiles = (
    readdirSync(import.meta.dirname, { recursive: true }) as string[]
).filter((file) => file.endsWith('.controller.ts'))

// `import.meta.glob` is Vite-only; Bun's test runtime does not transform it.
const controllers = (
    await Promise.all(
        controllerFiles.map(
            (file) => import(path.join(import.meta.dirname, file))
        )
    )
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
        const extra = [...served]
            .filter(
                (key) => !promised.has(key) && !KNOWN_UNCONTRACTED.includes(key)
            )
            .sort()

        expect(
            extra,
            'a served route the contract dropped: its client can no longer reach it'
        ).toEqual([])
    })
})
