import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'

import { RuntimePolicyService } from './runtime-policy.service'

const principal = (scopes: readonly string[] = []): WorkloadPrincipal => ({
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-1',
    scopes,
    expiresAt: 4_102_444_800_000,
})

const authorize = (
    service: RuntimePolicyService['Service'],
    procedure: string,
    scopes: readonly string[] = []
) =>
    Effect.runPromise(
        service.authorize({
            workload: principal(scopes),
            method: 'GET',
            pathname: `/api${procedure}`,
            procedure,
            mutation: false,
            requestId: 'req-1',
        })
    )

describe('RuntimePolicyService', () => {
    it('allows meta routes with no additional scope and records their action', async () => {
        const service = new RuntimePolicyService.live()

        await expect(authorize(service, '/v1/meta')).resolves.toEqual({
            allowed: true,
            action: 'meta.info',
            scope: null,
        })
        await expect(authorize(service, '/v1/meta/whoami')).resolves.toEqual({
            allowed: true,
            action: 'meta.whoami',
            scope: null,
        })
    })

    it('requires the discovery scope for discovery list and resolve', async () => {
        const service = new RuntimePolicyService.live()

        await expect(
            authorize(service, '/v1/discovery/services')
        ).resolves.toEqual({
            allowed: false,
            action: 'discovery.list',
            scope: 'discovery',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/discovery/services/worker')
        ).resolves.toEqual({
            allowed: false,
            action: 'discovery.resolve',
            scope: 'discovery',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/discovery/services/worker', ['discovery'])
        ).resolves.toEqual({
            allowed: true,
            action: 'discovery.resolve',
            scope: 'discovery',
        })
        await expect(
            authorize(service, '/v1/discovery/services', ['discovery'])
        ).resolves.toEqual({
            allowed: true,
            action: 'discovery.list',
            scope: 'discovery',
        })
    })

    it('requires logs.read for logs and stream, and allows unknown procedures to reach the 404 handler', async () => {
        const service = new RuntimePolicyService.live()

        await expect(authorize(service, '/v1/logs')).resolves.toEqual({
            allowed: false,
            action: 'logs.query',
            scope: 'logs.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/logs', ['logs.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'logs.query',
            scope: 'logs.read',
        })
        await expect(authorize(service, '/v1/logs/stream')).resolves.toEqual({
            allowed: false,
            action: 'logs.stream',
            scope: 'logs.read',
            stream: true,
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/logs/stream', ['logs.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'logs.stream',
            scope: 'logs.read',
            stream: true,
        })
        await expect(authorize(service, '/v1/unknown')).resolves.toEqual({
            allowed: true,
            action: '/v1/unknown',
            scope: null,
        })
    })

    it('flags denials as shadow in shadow mode', async () => {
        const service = new RuntimePolicyService.live('shadow')

        await expect(authorize(service, '/v1/logs')).resolves.toEqual({
            allowed: false,
            action: 'logs.query',
            scope: 'logs.read',
            mode: 'shadow',
        })
    })
})
