import { describe, expect, it } from 'vitest'

import {
    ENGINE_BROKER_CAPABILITIES,
    ENGINE_BROKER_VERBS,
    engineBrokerAuditRecordSchema,
    engineBrokerCapabilitySchema,
    nodeEngineBrokerContract as engineBrokerContract,
    engineBrokerCreateContainerResultSchema,
    engineBrokerInspectContainerResultSchema,
    engineBrokerLogsResultSchema,
    engineBrokerRefusalCodeSchema,
    engineBrokerRefusalSchema,
    engineBrokerRequestSchema,
    engineBrokerResponseSchema,
    engineBrokerSuccessResponseSchema,
    engineBrokerVerbSchema,
    isAllowlistedEngineBrokerCommand,
} from './engine-broker'

const DIGEST = `registry.example/app@sha256:${'a'.repeat(64)}`

const createRequest = {
    capability: 'containers.lifecycle',
    verb: 'createContainer',
    name: 'deployer-web',
    image: DIGEST,
    command: ['/app/server'],
    env: { NODE_ENV: 'production' },
    labels: { 'deployer.service': 'web' },
    user: { uid: 1000, gid: 1000 },
    networkMode: 'deployer-overlay',
    pidsLimit: 128,
    memoryBytes: 268_435_456,
    nanoCpus: 500_000_000,
} as const

const validRequests = [
    { capability: 'containers.read', verb: 'inspectContainer', name: 'web-1' },
    { capability: 'containers.read', verb: 'listContainers' },
    { capability: 'containers.logs', verb: 'logs', idOrName: 'web-1' },
    {
        capability: 'containers.exec',
        verb: 'exec',
        idOrName: 'web-1',
        command: ['id'],
        timeoutMs: 1_000,
        maxOutputBytes: 1_024,
    },
    createRequest,
    { capability: 'containers.lifecycle', verb: 'startContainer', id: 'web-1' },
    {
        capability: 'containers.lifecycle',
        verb: 'removeContainer',
        id: 'web-1',
    },
    { capability: 'images.read', verb: 'imageExists', image: DIGEST },
    { capability: 'images.pull', verb: 'pullImage', image: DIGEST },
    { capability: 'networks.read', verb: 'networkExists', name: 'overlay' },
    { capability: 'networks.read', verb: 'listNetworks' },
    { capability: 'swarm.read', verb: 'swarmNodeId' },
    { capability: 'swarm.read', verb: 'listServices' },
    { capability: 'swarm.read', verb: 'listTasks', service: 'web' },
]

describe('node-agent engine broker contract surface', () => {
    it('pins the eight capabilities, allowlisted verbs and one admin execute procedure', () => {
        expect(ENGINE_BROKER_CAPABILITIES).toEqual([
            'containers.read',
            'containers.lifecycle',
            'containers.exec',
            'containers.logs',
            'images.read',
            'images.pull',
            'networks.read',
            'swarm.read',
        ])
        expect(
            engineBrokerCapabilitySchema.safeParse('docker.root').success
        ).toBe(false)
        expect(ENGINE_BROKER_VERBS).toHaveLength(14)
        expect(engineBrokerVerbSchema.safeParse('runRaw').success).toBe(false)
        expect(Object.keys(engineBrokerContract)).toEqual(['execute'])
    })

    it('accepts strict allowlisted requests for every capability', () => {
        for (const request of validRequests) {
            expect(
                engineBrokerRequestSchema.safeParse(request).success,
                JSON.stringify(request)
            ).toBe(true)
        }
    })

    it('rejects raw Docker specs, socket paths, caller identity/grant and tenant fields', () => {
        const forbidden = [
            { HostConfig: { Privileged: true } },
            {
                hostConfig: {
                    Binds: ['/var/run/docker.sock:/var/run/docker.sock'],
                },
            },
            { binds: ['/var/run/docker.sock:/var/run/docker.sock'] },
            { dockerSocket: '/var/run/docker.sock' },
            { socketPath: '/var/run/docker.sock' },
            { rawSpec: { Image: DIGEST } },
            { privileged: true },
            { organizationId: 'org-other' },
            { callerId: 'runtime' },
            { grant: { capability: 'containers.lifecycle' } },
        ]
        for (const extra of forbidden) {
            expect(
                engineBrokerRequestSchema.safeParse({
                    ...createRequest,
                    ...extra,
                }).success,
                JSON.stringify(extra)
            ).toBe(false)
        }
    })

    it('rejects non-digest images, root users, host networking and unbounded values', () => {
        const invalidCreate = [
            { ...createRequest, image: 'nginx:latest' },
            { ...createRequest, user: { uid: 0, gid: 1000 } },
            { ...createRequest, user: { uid: 1000, gid: 0 } },
            { ...createRequest, networkMode: 'host' },
            { ...createRequest, networkMode: 'bridge' },
            { ...createRequest, networkMode: 'default' },
            { ...createRequest, pidsLimit: 65_537 },
            { ...createRequest, memoryBytes: 1_099_511_627_777 },
            { ...createRequest, nanoCpus: 64_000_000_001 },
        ]
        for (const request of invalidCreate) {
            expect(engineBrokerRequestSchema.safeParse(request).success).toBe(
                false
            )
        }
        expect(
            engineBrokerRequestSchema.safeParse({
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                tail: 1_001,
            }).success
        ).toBe(false)
        expect(
            engineBrokerRequestSchema.safeParse({
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                maxBytes: 65_537,
            }).success
        ).toBe(false)
        expect(
            engineBrokerRequestSchema.safeParse({
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['id'],
                timeoutMs: 30_001,
            }).success
        ).toBe(false)
        expect(
            engineBrokerRequestSchema.safeParse({
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['sh', '-c', 'id'],
            }).success
        ).toBe(false)
        expect(isAllowlistedEngineBrokerCommand(['node', '--version'])).toBe(
            true
        )
        expect(isAllowlistedEngineBrokerCommand(['sh', '-c', 'id'])).toBe(false)
    })

    it('validates bounded responses, audit rows and refusal shapes', () => {
        expect(
            engineBrokerResponseSchema.safeParse({
                ok: true,
                capability: 'containers.read',
                verb: 'inspectContainer',
                result: {
                    container: {
                        id: 'container-1',
                        running: true,
                        labels: {},
                        networks: [],
                        networkAddresses: {},
                        publishedPorts: [],
                        health: 'none',
                        healthcheckCommand: null,
                        healthLog: null,
                    },
                },
            }).success
        ).toBe(true)
        expect(
            engineBrokerInspectContainerResultSchema.safeParse({
                container: null,
            }).success
        ).toBe(true)
        expect(
            engineBrokerCreateContainerResultSchema.safeParse({
                containerId: 'container-1',
            }).success
        ).toBe(true)
        expect(
            engineBrokerLogsResultSchema.safeParse({
                output: 'x'.repeat(65_537),
                bytes: 65_537,
                truncated: false,
            }).success
        ).toBe(false)
        expect(
            engineBrokerSuccessResponseSchema.safeParse({
                ok: true,
                capability: 'containers.read',
                verb: 'listContainers',
                result: {
                    containers: Array.from({ length: 1_001 }, () => ({
                        id: 'c',
                        names: [],
                        labels: {},
                        running: true,
                    })),
                },
            }).success
        ).toBe(false)
        expect(
            engineBrokerAuditRecordSchema.safeParse({
                id: 1,
                callerId: 'runtime',
                capability: 'containers.read',
                verb: 'listContainers',
                allowed: true,
                reason: 'executed',
                requestHash: 'a'.repeat(64),
                createdAt: 1_000,
            }).success
        ).toBe(true)
        expect(
            engineBrokerRefusalSchema.parse({
                ok: false,
                code: 'capability_denied',
                dependency: 'engine-broker-grant',
                manualPath: 'Operator → Engine broker → grants',
                message: 'denied',
                retryable: false,
            }).code
        ).toBe('capability_denied')
        expect(
            engineBrokerRefusalCodeSchema.safeParse('raw_error').success
        ).toBe(false)
    })
})
