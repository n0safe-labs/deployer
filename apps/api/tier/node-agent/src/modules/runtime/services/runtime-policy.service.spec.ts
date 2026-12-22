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
    scopes: readonly string[] = [],
    method = 'GET'
) =>
    Effect.runPromise(
        service.authorize({
            workload: principal(scopes),
            method,
            pathname: `/api${procedure}`,
            procedure,
            mutation: method === 'POST',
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

    it('denies unknown procedures', async () => {
        const service = new RuntimePolicyService.live()

        await expect(authorize(service, '/v1/unknown')).resolves.toEqual({
            allowed: false,
            action: '/v1/unknown',
            scope: null,
            mode: 'enforce',
        })
    })

    it('maps meta.deployment, config and flags procedures from the shared registry', async () => {
        const service = new RuntimePolicyService.live()

        await expect(
            authorize(service, '/v1/meta/deployment')
        ).resolves.toEqual({
            allowed: false,
            action: 'meta.deployment',
            scope: 'identity',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/meta/deployment', ['identity'])
        ).resolves.toEqual({
            allowed: true,
            action: 'meta.deployment',
            scope: 'identity',
        })

        await expect(authorize(service, '/v1/config')).resolves.toEqual({
            allowed: false,
            action: 'config.get',
            scope: 'config.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/config', ['config.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'config.get',
            scope: 'config.read',
        })
        await expect(authorize(service, '/v1/config/watch')).resolves.toEqual({
            allowed: false,
            action: 'config.watch',
            scope: 'config.read',
            stream: true,
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/config/watch', ['config.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'config.watch',
            scope: 'config.read',
            stream: true,
        })

        await expect(authorize(service, '/v1/flags')).resolves.toEqual({
            allowed: false,
            action: 'flags.snapshot',
            scope: 'flags.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/flags', ['flags.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'flags.snapshot',
            scope: 'flags.read',
        })
        await expect(
            authorize(service, '/v1/flags/evaluate', ['flags.read'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'flags.evaluate',
            scope: 'flags.read',
        })
        await expect(
            authorize(service, '/v1/flags/evaluate', ['flags.read'], 'GET')
        ).resolves.toEqual({
            allowed: false,
            action: '/v1/flags/evaluate',
            scope: null,
            mode: 'enforce',
        })
        await expect(authorize(service, '/v1/flags/watch')).resolves.toEqual({
            allowed: false,
            action: 'flags.watch',
            scope: 'flags.read',
            stream: true,
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/flags/watch', ['flags.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'flags.watch',
            scope: 'flags.read',
            stream: true,
        })
    })

    it('requires logs.read for logs and stream', async () => {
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
    })

    it('flags denials as shadow in shadow mode', async () => {
        const service = new RuntimePolicyService.live('shadow')

        await expect(authorize(service, '/v1/logs')).resolves.toEqual({
            allowed: false,
            action: 'logs.query',
            scope: 'logs.read',
            mode: 'shadow',
        })
        await expect(authorize(service, '/v1/unknown')).resolves.toEqual({
            allowed: false,
            action: '/v1/unknown',
            scope: null,
            mode: 'shadow',
        })
    })

    it('enforces an effective policy over features, procedures and scopes', async () => {
        const service = new RuntimePolicyService.live({
            mode: 'enforce',
            effectivePolicy: {
                allowedFeatures: ['identity', 'discovery', 'logs'],
                deniedProcedures: ['logs.stream'],
                allowedScopes: ['identity', 'discovery', 'logs.read'],
            },
        })

        await expect(authorize(service, '/v1/config')).resolves.toEqual({
            allowed: false,
            action: 'config.get',
            scope: 'config.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/config', ['config.read'])
        ).resolves.toEqual({
            allowed: false,
            action: 'config.get',
            scope: 'config.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/logs/stream', ['logs.read'])
        ).resolves.toEqual({
            allowed: false,
            action: 'logs.stream',
            scope: 'logs.read',
            stream: true,
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/logs', ['logs.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'logs.query',
            scope: 'logs.read',
        })
        await expect(authorize(service, '/v1/meta')).resolves.toEqual({
            allowed: true,
            action: 'meta.info',
            scope: null,
        })
    })

    it('denies when the effective policy scope set excludes the required scope', async () => {
        const service = new RuntimePolicyService.live({
            effectivePolicy: {
                allowedFeatures: ['identity', 'discovery'],
                deniedProcedures: [],
                allowedScopes: ['identity'],
            },
        })

        await expect(
            authorize(service, '/v1/discovery/services', ['discovery'])
        ).resolves.toEqual({
            allowed: false,
            action: 'discovery.list',
            scope: 'discovery',
            mode: 'enforce',
        })
    })

    it('fails closed when the policy loader returns null or fails', async () => {
        const nullService = new RuntimePolicyService.live({
            loadEffectivePolicy: () => Effect.succeed(null),
        })
        await expect(authorize(nullService, '/v1/meta')).resolves.toEqual({
            allowed: false,
            action: 'meta.info',
            scope: null,
            mode: 'enforce',
        })

        const failingService = new RuntimePolicyService.live({
            loadEffectivePolicy: () => Effect.fail(new Error('unavailable')),
        })
        await expect(
            authorize(failingService, '/v1/logs', ['logs.read'])
        ).resolves.toEqual({
            allowed: false,
            action: 'logs.query',
            scope: 'logs.read',
            mode: 'enforce',
        })
    })

    it('describes a configured or loaded effective policy without weakening authorize', async () => {
        const policy = {
            allowedFeatures: ['identity', 'config'],
            deniedProcedures: ['logs.query'],
            allowedScopes: ['identity', 'config.read'],
            scopeKind: 'organization',
            scopeRef: 'org-1',
            revision: 3,
        }
        const staticService = new RuntimePolicyService.live({
            effectivePolicy: policy,
        })
        await expect(
            Effect.runPromise(staticService.describeEffectivePolicy())
        ).resolves.toEqual(policy)

        const loaded: string[] = []
        const loaderService = new RuntimePolicyService.live({
            loadEffectivePolicy: (input) => {
                loaded.push(input.procedure)
                return Effect.succeed(policy)
            },
        })
        const input = {
            workload: principal(),
            method: 'GET',
            pathname: '/api/v1/meta/whoami',
            procedure: '/v1/meta/whoami',
            mutation: false,
            requestId: 'req-whoami',
        }
        await expect(
            Effect.runPromise(loaderService.describeEffectivePolicy(input))
        ).resolves.toEqual(policy)
        expect(loaded).toEqual(['/v1/meta/whoami'])

        const noPolicy = new RuntimePolicyService.live()
        await expect(
            Effect.runPromise(noPolicy.describeEffectivePolicy(input))
        ).resolves.toBeNull()

        const nullLoader = new RuntimePolicyService.live({
            loadEffectivePolicy: () => Effect.succeed(null),
        })
        await expect(
            Effect.runPromise(nullLoader.describeEffectivePolicy(input))
        ).resolves.toBeNull()

        const failingLoader = new RuntimePolicyService.live({
            loadEffectivePolicy: () => Effect.fail(new Error('unavailable')),
        })
        await expect(
            Effect.runPromise(failingLoader.describeEffectivePolicy(input))
        ).resolves.toBeNull()
        // Introspection must not loosen authorize's fail-closed denial.
        await expect(authorize(failingLoader, '/v1/meta')).resolves.toEqual({
            allowed: false,
            action: 'meta.info',
            scope: null,
            mode: 'enforce',
        })
    })

    it('allows according to a loaded effective policy', async () => {
        const loaded: string[] = []
        const service = new RuntimePolicyService.live({
            loadEffectivePolicy: (input) => {
                loaded.push(input.procedure)
                return Effect.succeed({
                    allowedFeatures: ['identity', 'config'],
                    deniedProcedures: [],
                    allowedScopes: ['identity', 'config.read'],
                })
            },
        })

        await expect(
            authorize(service, '/v1/config', ['config.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'config.get',
            scope: 'config.read',
        })
        expect(loaded).toEqual(['/v1/config'])
    })

    it('maps G04 process, job, schedule and event procedures and scopes', async () => {
        const service = new RuntimePolicyService.live()

        await expect(authorize(service, '/v1/processes')).resolves.toEqual({
            allowed: false,
            action: 'processes.list',
            scope: 'processes.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/processes', ['processes.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'processes.list',
            scope: 'processes.read',
        })
        await expect(
            authorize(service, '/v1/processes/abc/logs', ['processes.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'processes.logs',
            scope: 'processes.read',
            stream: true,
        })
        await expect(
            authorize(
                service,
                '/v1/processes/exec',
                ['processes.write'],
                'POST'
            )
        ).resolves.toEqual({
            allowed: false,
            action: 'processes.exec',
            scope: 'processes.exec',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/processes/exec', ['processes.exec'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'processes.exec',
            scope: 'processes.exec',
        })

        await expect(
            authorize(service, '/v1/jobs/abc/await', ['jobs.read'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'jobs.await',
            scope: 'jobs.read',
        })
        await expect(
            authorize(service, '/v1/jobs/abc', ['jobs.write'], 'DELETE')
        ).resolves.toEqual({
            allowed: true,
            action: 'jobs.cancel',
            scope: 'jobs.write',
        })

        await expect(
            authorize(
                service,
                '/v1/schedules/abc',
                ['schedules.manage'],
                'DELETE'
            )
        ).resolves.toEqual({
            allowed: true,
            action: 'schedules.delete',
            scope: 'schedules.manage',
        })
        await expect(
            authorize(
                service,
                '/v1/schedules/abc/run-now',
                ['schedules.manage'],
                'POST'
            )
        ).resolves.toEqual({
            allowed: true,
            action: 'schedules.runNow',
            scope: 'schedules.manage',
        })
        await expect(
            authorize(service, '/v1/events', ['events.publish'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'events.publish',
            scope: 'events.publish',
        })
        await expect(
            authorize(service, '/v1/events/lifecycle', ['events.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'events.lifecycle',
            scope: 'events.read',
            stream: true,
        })
    })

    it('maps G05 peer auth and access-log procedures and scopes', async () => {
        const service = new RuntimePolicyService.live()

        await expect(
            authorize(service, '/v1/auth/peer-assertion', ['identity'], 'POST')
        ).resolves.toEqual({
            allowed: false,
            action: 'auth.peerAssertion',
            scope: 'auth.peer',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/auth/peer-assertion', ['auth.peer'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'auth.peerAssertion',
            scope: 'auth.peer',
        })
        await expect(
            authorize(service, '/v1/auth/peer/verify', ['auth.verify'], 'POST')
        ).resolves.toEqual({
            allowed: true,
            action: 'auth.peerVerify',
            scope: 'auth.verify',
        })
        await expect(
            authorize(service, '/v1/auth/peer/verify', ['auth.verify'], 'GET')
        ).resolves.toMatchObject({
            allowed: false,
            action: '/v1/auth/peer/verify',
            scope: null,
            mode: 'enforce',
        })
        await expect(authorize(service, '/v1/access-log')).resolves.toEqual({
            allowed: false,
            action: 'accessLog.query',
            scope: 'access_log.read',
            mode: 'enforce',
        })
        await expect(
            authorize(service, '/v1/access-log', ['access_log.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'accessLog.query',
            scope: 'access_log.read',
        })

        const featureGated = new RuntimePolicyService.live({
            effectivePolicy: {
                allowedFeatures: ['identity'],
                deniedProcedures: [],
                allowedScopes: ['identity', 'auth.peer', 'access_log.read'],
            },
        })
        await expect(
            authorize(
                featureGated,
                '/v1/auth/peer-assertion',
                ['auth.peer'],
                'POST'
            )
        ).resolves.toMatchObject({
            allowed: false,
            action: 'auth.peerAssertion',
            scope: 'auth.peer',
            mode: 'enforce',
        })
        await expect(
            authorize(featureGated, '/v1/access-log', ['access_log.read'])
        ).resolves.toMatchObject({
            allowed: false,
            action: 'accessLog.query',
            scope: 'access_log.read',
            mode: 'enforce',
        })
    })

    it('denies G04 features excluded by the effective policy', async () => {
        const service = new RuntimePolicyService.live({
            effectivePolicy: {
                allowedFeatures: ['identity', 'processes'],
                deniedProcedures: [],
                allowedScopes: ['identity', 'processes.read', 'jobs.read'],
            },
        })

        await expect(
            authorize(service, '/v1/processes', ['processes.read'])
        ).resolves.toEqual({
            allowed: true,
            action: 'processes.list',
            scope: 'processes.read',
        })
        await expect(
            authorize(service, '/v1/jobs', ['jobs.read'])
        ).resolves.toEqual({
            allowed: false,
            action: 'jobs.list',
            scope: 'jobs.read',
            mode: 'enforce',
        })
    })
})
