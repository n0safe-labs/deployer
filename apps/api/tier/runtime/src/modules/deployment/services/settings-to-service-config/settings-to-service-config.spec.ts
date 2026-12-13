import { describe, expect, it } from 'vitest'

import { applySettingsToSavedService } from './settings-to-service-config'

import type { SavedServiceConfig } from '../deployment-request-resolution/deployment-request-resolution'

const base = (
    overrides: Partial<SavedServiceConfig> = {}
): SavedServiceConfig => ({
    providerId: 'github',
    providerConfig: { dockerfilePath: 'Dockerfile' },
    builderId: 'dockerfile',
    builderConfig: { startCommand: 'node index.js' },
    port: 3000,
    healthCheckPath: '/healthz',
    healthCheckInterval: 30,
    healthCheckTimeout: 5,
    healthCheckRetries: 3,
    environmentVariables: { NODE_ENV: 'production' },
    secretEnvironmentVariables: [],
    environmentVariableScopes: {},
    resourceLimits: { cpu: '1', memory: '512MiB' },
    replicas: 2,
    restartPolicy: { condition: 'on-failure', maxAttempts: 3 },
    metadata: null,
    processes: [],
    portMappings: [],
    ...overrides,
})

const apply = (
    set: Record<string, unknown>,
    unset: string[] = [],
    service = base()
) => applySettingsToSavedService(service, { set, unset })

describe('applySettingsToSavedService', () => {
    it('maps replicas and truncates a fractional count', () => {
        expect(apply({ 'runtime.replicas': 3.9 }).replicas).toBe(3)
    })

    it('maps CPU and memory into the resource-limits shape the resolver reads', () => {
        const next = apply({
            'runtime.cpuCores': 0.5,
            'runtime.memoryMiB': 1024,
        })

        expect(next.resourceLimits?.cpu).toBe('0.5')
        expect(next.resourceLimits?.memory).toBe('1024MiB')
    })

    it('pins the environment image and never deletes the base one', () => {
        const before = base({ providerConfig: { image: 'registry/base:1' } })

        const after = apply({ 'runtime.image': 'registry/base:2' }, [], before)
        expect(after.providerConfig?.image).toBe('registry/base:2')

        // Unsetting is a no-op on the base: removing the override reveals the saved image,
        // it must never delete it (the deploy would then have no source at all).
        const reverted = apply({}, ['runtime.image'], before)
        expect(reverted.providerConfig?.image).toBe('registry/base:1')
    })

    it('maps the start command and the Dockerfile path to the fields the resolver reads', () => {
        const next = apply({
            'runtime.startCommand': 'bun run start',
            'build.dockerfilePath': 'docker/Dockerfile.web',
        })

        expect(next.builderConfig?.startCommand).toBe('bun run start')
        expect(next.providerConfig?.dockerfilePath).toBe(
            'docker/Dockerfile.web'
        )
    })

    it('merges a restart-policy condition without dropping delaySeconds', () => {
        const service = base({
            restartPolicy: { condition: 'any', delaySeconds: 5 },
        })
        const next = apply(
            {
                'runtime.restartPolicy': 'on-failure',
                'runtime.restartMaxAttempts': 5,
            },
            [],
            service
        )

        expect(next.restartPolicy).toEqual({
            condition: 'on-failure',
            maxAttempts: 5,
            delaySeconds: 5,
        })
    })

    it('maps the restart delay, network mode and the probe shape', () => {
        const next = apply({
            'runtime.restartDelaySeconds': 15,
            'runtime.networkMode': 'overlay',
            'runtime.health.method': 'HEAD',
            'runtime.health.port': 8080,
            'runtime.health.expectedStatus': 204,
        })

        expect(next.restartPolicy?.delaySeconds).toBe(15)
        expect(next.builderConfig?.networkMode).toBe('overlay')
        expect(next.healthCheckMethod).toBe('HEAD')
        expect(next.healthCheckPort).toBe(8080)
        expect(next.healthCheckExpectedStatus).toBe(204)
    })

    it('maps the rolling-update shape into builderConfig', () => {
        const next = apply({
            'runtime.update.parallelism': 2,
            'runtime.update.delaySeconds': 10,
            'runtime.update.order': 'stop-first',
            'runtime.update.failureAction': 'pause',
            'runtime.update.monitorSeconds': 15,
            'runtime.update.maxFailureRatio': 0.25,
        })

        expect(next.builderConfig?.updateConfig).toEqual({
            parallelism: 2,
            delayMs: 10_000,
            order: 'stop-first',
            failureAction: 'pause',
            monitorMs: 15_000,
            maxFailureRatio: 0.25,
        })
    })

    it('maps placement rows into swarm constraint strings', () => {
        const next = apply({
            'runtime.placement.constraints': [
                { key: 'node.labels.zone', operator: 'eq', value: 'eu-west' },
                { key: 'node.role', operator: 'ne', value: 'manager' },
                { key: 'not.allowed', operator: 'eq', value: 'x' },
            ],
            'runtime.placement.strategy': 'spread',
        })

        expect(next.builderConfig?.placement).toEqual({
            constraints: ['node.labels.zone==eu-west', 'node.role!=manager'],
            strategy: 'spread',
        })
    })

    it('carries the group placement.regions setting into builderConfig', () => {
        const next = apply({
            // B05: the group setting arrives under its OWN key; there is no
            // `runtime.placement.regions` registry entry.
            'placement.regions': ['eu-west', ' us-east ', ''],
        })

        expect(next.builderConfig?.placement).toEqual({
            constraints: [],
            regions: ['eu-west', 'us-east'],
        })
    })

    it('maps the primary port and published port rows', () => {
        const next = apply({
            'runtime.port': 8080,
            'runtime.ports.entries': [
                { containerPort: 9090, hostPort: 19090, protocol: 'tcp' },
                { containerPort: 9091, protocol: 'udp' },
            ],
        })

        expect(next.port).toBe(8080)
        expect(next.portMappings).toEqual([
            { containerPort: 9090, hostPort: 19090, protocol: 'tcp' },
            { containerPort: 9091, protocol: 'udp' },
        ])
    })

    it('maps volume rows into builderConfig.volumeMounts', () => {
        const next = apply({
            'runtime.volumes': [
                {
                    kind: 'volume',
                    source: 'uploads',
                    target: '/data/uploads',
                    readOnly: false,
                },
                {
                    kind: 'bind',
                    source: '/srv/cache',
                    target: '/cache',
                    readOnly: true,
                },
            ],
        })

        expect(next.builderConfig?.volumeMounts).toEqual([
            { type: 'volume', source: 'uploads', target: '/data/uploads' },
            {
                type: 'bind',
                source: '/srv/cache',
                target: '/cache',
                readOnly: true,
            },
        ])
    })

    it('clears a key on unset', () => {
        const next = apply({}, [
            'runtime.replicas',
            'runtime.startCommand',
            'build.dockerfilePath',
        ])

        expect(next.replicas).toBeNull()
        expect(next.builderConfig?.startCommand).toBeUndefined()
        expect(next.providerConfig?.dockerfilePath).toBeUndefined()
    })

    it('does not mutate the saved service', () => {
        const service = base()
        apply({ 'runtime.replicas': 9 }, [], service)

        expect(service.replicas).toBe(2)
    })

    it('ignores an unknown key instead of inventing a field', () => {
        expect(apply({ 'runtime.notAKey': 1 }).replicas).toBe(2)
    })
})
