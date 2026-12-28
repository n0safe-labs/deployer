import 'reflect-metadata'

import { describe, expect, it } from 'vitest'

import { buildMeshRouters } from '@deployer/mesh-router'
import { auditRouter } from '@deployer/nest-effect'
import { nodeAgentContract } from '@deployer/node-agent-contracts'
import { auditModules, type AuditedModule } from '@deployer/shared/server'

import { AccessController } from './modules/mesh/controllers/access.controller'
import { DirectoryController } from './modules/mesh/controllers/directory.controller'
import { EgressController } from './modules/mesh/controllers/egress.controller'
import { ImagesController } from './modules/mesh/controllers/images.controller'
import { LogsController } from './modules/mesh/controllers/logs.controller'
import { RelayController } from './modules/mesh/controllers/relay.controller'
import { RosterController } from './modules/mesh/controllers/roster.controller'
import { NodeDoorController } from './modules/node/node-door.controller'
import { ProbeController } from './modules/node/probe.controller'
import { RuntimeController } from './modules/runtime/controllers/runtime.controller'
import { SERVICE_DOOR_PROCEDURES } from './transport/service-door'

/**
 * Node-agent procedures transport authentication is delegated by design: the peer websocket verifies the swarm
 * credential at upgrade, the unix sockets rely on their mode/allowlist plus requireNodeDoor, and UnixTransport
 * verifies the workload bearer token. Each procedure still carries an accessDelegated declaration with an honest
 * reason so strict boot auditing is non-vacuous.
 *
 * `@UseInterceptors(ImplementInterceptor)` (not `@Implement`) supplies the method metadata the boot audit reads
 * without registering any Nest HTTP route or openapi path.
 */
const meshInstances = [
    new AccessController(),
    new DirectoryController(),
    new EgressController(),
    new ImagesController(),
    new LogsController(),
    new RelayController(),
    new RosterController(),
    new NodeDoorController(),
    new ProbeController(),
]
const runtime = new RuntimeController()
const instances = [...meshInstances, runtime]

const mounted: AuditedModule = {
    controllers: {
        values: () =>
            instances.map((instance) => ({
                instance,
                metatype: instance.constructor,
            })),
    },
}

const { audit, unauditable } = auditModules([mounted])

const RUNTIME_PROCEDURES = [
    'info',
    'whoami',
    'resolve',
    'list',
    'logs',
    'stream',
    'metrics',
    'config',
    'flags',
    'jobs',
    'jobRuns',
    'jobsEnqueue',
    'jobsGet',
] as const

const ROSTER_NODE_ONLY = [
    'rotatePlatformSecretOnNode',
    'retirePlatformSecretOnNode',
    'fleetSecrets',
    'join',
    'setting',
] as const

describe('node-agent authz declarations', () => {
    it('declares every mesh and runtime procedure without exposing a public HTTP surface', () => {
        expect(unauditable).toEqual([])
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.deferred).toEqual([])
        expect(audit.publicSurface).toEqual([])
        // 45 mesh procedures (including EgressController's nested 3) + 13 runtime procedures.
        expect(audit.declared).toHaveLength(58)
        expect(audit.delegated).toHaveLength(58)
        for (const entry of audit.delegated) {
            expect(entry.reason.trim(), entry.path).not.toBe('')
        }
    })

    it('maps every service-door allowlist id to a declared procedure', () => {
        const routers = buildMeshRouters(
            {
                controllers: meshInstances.map((instance) => ({
                    metatype: instance.constructor,
                    instance,
                    singleton: true,
                })),
                providers: [],
            },
            {
                contract: nodeAgentContract,
                serviceProcedures: SERVICE_DOOR_PROCEDURES,
            }
        )

        for (const id of SERVICE_DOOR_PROCEDURES) {
            const [group, key] = id.split('.')
            const target = routers.node[group as string]?.[key as string]
            expect(target, id).toBeDefined()
            const check = auditRouter(target, id)
            expect(check.undeclared, id).toEqual([])
            expect(check.declared.length, id).toBeGreaterThan(0)
        }
        const serviceAudit = auditRouter(routers.node)
        expect(serviceAudit.undeclared).toEqual([])
        // 15 allowlisted ids, with the nested node.egress router expanding to apply/status/remove.
        expect(serviceAudit.declared).toHaveLength(17)
    })

    it('declares every node-door and roster node-only procedure behind requireNodeDoor', () => {
        const declaredPaths = new Set(audit.declared)
        const delegatedReason = new Map(
            audit.delegated.map((entry) => [entry.path, entry.reason])
        )
        for (const method of Object.keys(NodeDoorController.procedures)) {
            const path = `NodeDoorController.${method}`
            expect(declaredPaths.has(path), path).toBe(true)
            expect(delegatedReason.get(path), path).toContain('requireNodeDoor')
        }
        for (const method of ROSTER_NODE_ONLY) {
            const path = `RosterController.${method}`
            expect(declaredPaths.has(path), path).toBe(true)
            expect(delegatedReason.get(path), path).toContain('requireNodeDoor')
        }
    })

    it('declares every runtime procedure delegated with a non-empty reason', () => {
        const declaredPaths = new Set(audit.declared)
        const delegatedReason = new Map(
            audit.delegated.map((entry) => [entry.path, entry.reason])
        )
        for (const method of RUNTIME_PROCEDURES) {
            const path = `RuntimeController.${method}`
            expect(declaredPaths.has(path), path).toBe(true)
            expect(delegatedReason.get(path)?.trim(), path).not.toBe('')
        }
    })
})
