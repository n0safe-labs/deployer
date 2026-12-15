import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import { nodeAgentContract } from '@deployer/node-agent-contracts'

import {
    SERVICE_DOOR_PROCEDURE_METADATA,
    SERVICE_DOOR_PROCEDURES,
} from './service-door'
import {
    assertServiceDoorSecretFree,
    contractOutputFields,
    NODE_STATE_PUBLIC_FIELDS,
    secretFieldViolation,
    ServiceDoorSecurityError,
} from './service-door.security'

const fakeContract = (output: z.ZodType) => ({
    directory: {
        register: {
            '~orpc': { outputSchemas: [output] },
        },
    },
})

describe('service-door secret-free security gate (P0-1)', () => {
    it('freezes a golden allowlist where every id declares secretFree: true', () => {
        expect([...SERVICE_DOOR_PROCEDURES]).toEqual([
            'directory.register',
            'directory.unregister',
            'directory.resolve',
            'directory.snapshot',
            'relay.call',
            'logs.stream',
            'probe.exec',
            'access.verify',
            'roster.check',
            'roster.view',
            'node.fleetSecrets',
            'node.labels',
            'node.statePublic',
            'node.status',
            'node.egress',
        ])
        for (const id of SERVICE_DOOR_PROCEDURES) {
            expect(SERVICE_DOOR_PROCEDURE_METADATA[id]?.secretFree).toBe(true)
        }
        for (const forbidden of [
            'node.state',
            'node.settings',
            'node.configure',
            'roster.setting',
            'roster.credential',
            'roster.rotate',
            'roster.token',
            'roster.join',
        ]) {
            expect(SERVICE_DOOR_PROCEDURES).not.toContain(forbidden)
        }
    })

    it('walks the real contract output schemas of every allowlisted id and finds no secret field', () => {
        expect(() => {
            assertServiceDoorSecretFree({
                contract: nodeAgentContract,
                serviceProcedures: SERVICE_DOOR_PROCEDURES,
            })
        }).not.toThrow()

        // Every structured allowlisted contract is introspectable, and the public node projection is exact.
        for (const id of [
            'directory.register',
            'directory.snapshot',
            'access.verify',
            'roster.view',
            'node.fleetSecrets',
            'node.statePublic',
            'node.status',
            'node.egress',
        ]) {
            expect(
                contractOutputFields(nodeAgentContract, id).length,
                id
            ).toBeGreaterThan(0)
        }
        const publicFields = contractOutputFields(
            nodeAgentContract,
            'node.statePublic'
        )
            .filter((path) => path.length === 1)
            .map((path) => path[0])
            .sort()
        expect(publicFields).toEqual([...NODE_STATE_PUBLIC_FIELDS].sort())
    })

    it.each([
        'platformSecret',
        'platformSecretPrevious',
        'databaseUrl',
        'peerServiceToken',
        'joinToken',
        'swarmConfig',
        'edge.token',
        'sealed-secret.payload',
    ])('rejects a contract output field named %s', (field) => {
        const contract = fakeContract(
            z.object({
                agentId: z.string(),
                [field]: z.string().optional(),
            })
        )
        expect(() => {
            assertServiceDoorSecretFree({
                contract,
                serviceProcedures: ['directory.register'],
            })
        }).toThrow(ServiceDoorSecurityError)
    })

    it('rejects a nested secret-like field', () => {
        const contract = fakeContract(
            z.object({
                agentId: z.string(),
                nested: z.object({ platformSecret: z.string() }),
            })
        )
        expect(() => {
            assertServiceDoorSecretFree({
                contract,
                serviceProcedures: ['directory.register'],
            })
        }).toThrow(/nested\.platformSecret/)
    })

    it('refuses an id with no secretFree classification, or a missing allowlist', () => {
        const contract = fakeContract(z.object({ ok: z.boolean() }))
        expect(() => {
            assertServiceDoorSecretFree({
                contract,
                serviceProcedures: ['directory.register'],
                metadata: {},
            })
        }).toThrow(/secretFree/)
        expect(() => {
            assertServiceDoorSecretFree({
                contract,
                serviceProcedures: undefined,
            })
        }).toThrow(/explicit serviceProcedures allowlist/)
    })

    it('refuses a node.statePublic schema that grows beyond its public fields', () => {
        const contract = {
            node: {
                statePublic: {
                    '~orpc': {
                        outputSchemas: [
                            z.object({
                                agentId: z.string(),
                                configured: z.boolean(),
                                nodeId: z.string().nullable(),
                                setupState: z.string().nullable(),
                                strategy: z.string().nullable(),
                                exposeMe: z.string(),
                            }),
                        ],
                    },
                },
            },
        }
        expect(() => {
            assertServiceDoorSecretFree({
                contract,
                serviceProcedures: ['node.statePublic'],
            })
        }).toThrow(/exactly/)
    })

    it('classifies secret-like field paths without flagging safe inventory fields', () => {
        expect(secretFieldViolation(['secrets'])).toBeNull()
        expect(secretFieldViolation(['fingerprint'])).toBeNull()
        expect(secretFieldViolation(['signingKey'])).toBeNull()
        expect(secretFieldViolation(['keys'])).toBeNull()
        expect(secretFieldViolation(['edge', 'token'])).toBe('edge')
        expect(secretFieldViolation(['sealed-secret', 'value'])).toBe(
            'sealed-secret'
        )
    })
})
