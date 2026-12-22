import { describe, expect, it } from 'vitest'

import {
    ENGINE_BROKER_CAPABILITIES,
    ENGINE_BROKER_VERBS,
    engineBrokerContract,
    engineBrokerInspectContainerResultSchema,
    engineBrokerLogsResultSchema,
    engineBrokerRequestSchema,
    engineBrokerResponseSchema,
    engineBrokerSuccessResponseSchema,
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

describe('runtime engine broker contract', () => {
    it('exposes the eight capabilities, allowlisted verbs and one safe execute procedure', () => {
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
        expect(ENGINE_BROKER_VERBS).toHaveLength(14)
        expect(Object.keys(engineBrokerContract)).toEqual(['execute'])
    })

    it('accepts strict capability requests and rejects raw Docker/socket/identity fields', () => {
        expect(engineBrokerRequestSchema.safeParse(createRequest).success).toBe(
            true
        )
        expect(
            engineBrokerRequestSchema.safeParse({
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['node', '--version'],
            }).success
        ).toBe(true)
        for (const extra of [
            { organizationId: 'org-other' },
            { callerId: 'runtime' },
            { grant: { capability: 'images.pull' } },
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
        ]) {
            expect(
                engineBrokerRequestSchema.safeParse({
                    ...createRequest,
                    ...extra,
                }).success,
                JSON.stringify(extra)
            ).toBe(false)
        }
        expect(
            engineBrokerRequestSchema.safeParse({
                ...createRequest,
                image: 'nginx:latest',
            }).success
        ).toBe(false)
        expect(
            engineBrokerRequestSchema.safeParse({
                ...createRequest,
                user: { uid: 0, gid: 0 },
            }).success
        ).toBe(false)
        expect(
            engineBrokerRequestSchema.safeParse({
                ...createRequest,
                networkMode: 'host',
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
    })

    it('validates bounded results and propagates typed refusal shapes without socket paths in results', () => {
        const success = {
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
        } as const
        expect(engineBrokerResponseSchema.safeParse(success).success).toBe(true)
        expect(
            engineBrokerInspectContainerResultSchema.safeParse({
                container: null,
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
                ...success,
                capability: 'containers.read',
                verb: 'listTasks',
                result: {
                    tasks: Array.from({ length: 2_001 }, () => ({
                        id: 'task',
                        serviceId: 'svc',
                        nodeId: null,
                        desiredState: null,
                        state: null,
                        labels: {},
                        networkAddresses: {},
                    })),
                },
            }).success
        ).toBe(false)
        expect(
            engineBrokerResponseSchema.parse({
                ok: false,
                code: 'broker_not_configured',
                dependency: 'engine-broker',
                manualPath: 'Mount the engine-broker socket',
                message: 'not configured',
                retryable: false,
            })
        ).toMatchObject({ ok: false, code: 'broker_not_configured' })
        expect(
            engineBrokerResponseSchema.safeParse({
                ok: false,
                code: 'not_a_code',
                dependency: 'engine-broker',
                manualPath: 'path',
                message: 'bad',
                retryable: false,
            }).success
        ).toBe(false)
        expect(JSON.stringify(success)).not.toContain('docker.sock')
    })
})
