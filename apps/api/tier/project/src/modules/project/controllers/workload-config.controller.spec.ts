import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type { ProjectWorkloadConfigSnapshot } from '@deployer/project-contracts'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

import { EnvironmentVariableService } from '../services/environment-variable/environment-variable.service'

import { WorkloadConfigController } from './workload-config.controller'

const WORKLOAD_KEY = 'svc-project-workload-config-test-key'
const NOW = Math.floor(Date.now() / 1000)
const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

function mint(
    options: {
        readonly scopes?: readonly string[]
        readonly project?: string
        readonly service?: string
        readonly deployment?: string
        readonly environment?: string
        readonly exp?: number
    } = {}
): string {
    const payload = {
        aud: 'deployer-runtime',
        sub: options.service ?? 'service-1',
        deployment: options.deployment ?? 'deployment-1',
        project: options.project ?? 'project-1',
        environment: options.environment ?? 'production',
        scopes: options.scopes ?? ['config.read'],
        iat: NOW - 10,
        exp: options.exp ?? NOW + 3600,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(WORKLOAD_KEY, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const secrets: PurposeSecretsShape = {
    get: () => Effect.succeed(null),
    accepted: (purpose) =>
        Effect.succeed(
            purpose === 'workload' || purpose === 'claim' ? [WORKLOAD_KEY] : []
        ),
    ring: () => Effect.succeed(null),
}

const RESOLUTION = {
    environment: { id: 'env-1', name: 'Production', kind: 'stable' },
    entries: [
        {
            key: 'PUBLIC_URL',
            source: 'environment' as const,
            scope: 'runtime' as const,
            isSecret: false,
            value: 'https://app.test',
        },
        {
            key: 'BOTH_FLAG',
            source: 'service' as const,
            scope: 'both' as const,
            isSecret: false,
            value: 'enabled',
        },
        {
            key: 'BUILD_ONLY',
            source: 'environment' as const,
            scope: 'build' as const,
            isSecret: false,
            value: 'build-only-value',
        },
        {
            key: 'API_SECRET',
            source: 'environment' as const,
            scope: 'runtime' as const,
            isSecret: true,
            value: 'secret-plaintext-must-not-leak',
        },
    ],
}

function harness() {
    const service = {
        resolveForWorkload: vi.fn(() => Effect.succeed(RESOLUTION)),
    }
    const context = (authorization?: string) => ({
        ...(authorization === undefined
            ? {}
            : { request: { headers: { authorization } } }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PurposeSecrets, secrets),
                Context.add(EnvironmentVariableService, service as never)
            )
        ),
    })
    return { controller: new WorkloadConfigController(), service, context }
}

describe('WorkloadConfigController', () => {
    const audit = auditController(
        new WorkloadConfigController(),
        'workloadConfig'
    )

    it('declares exactly one delegated access reason on its procedure', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(['workloadConfig.config'])
        expect(audit.delegated).toHaveLength(1)
        expect(audit.delegated[0]?.reason.trim()).not.toBe('')
    })

    it('refuses a missing or invalid token before running the handler', async () => {
        const h = harness()

        await expect(
            callProcedure(h.controller.config(), {}, h.context())
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                h.controller.config(),
                {},
                h.context('Bearer not-a-token')
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(h.service.resolveForWorkload).not.toHaveBeenCalled()
    })

    it('refuses a token without the config.read scope', async () => {
        const h = harness()
        const token = mint({ scopes: ['identity', 'flags.read'] })

        await expect(
            callProcedure(
                h.controller.config(),
                {},
                h.context(`Bearer ${token}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.service.resolveForWorkload).not.toHaveBeenCalled()
    })

    it('refuses a token that does not identify a project', async () => {
        const h = harness()
        const token = mint({ project: '' })

        await expect(
            callProcedure(
                h.controller.config(),
                {},
                h.context(`Bearer ${token}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.service.resolveForWorkload).not.toHaveBeenCalled()
    })

    it('maps the workload snapshot from the token and never leaks secrets', async () => {
        const h = harness()
        const token = mint({
            scopes: ['config.read'],
            project: 'project-from-token',
            service: 'service-from-token',
            deployment: 'deployment-from-token',
            environment: 'production-token',
        })

        const result = await callProcedure<ProjectWorkloadConfigSnapshot>(
            h.controller.config(),
            {
                projectId: 'attacker-project',
                serviceId: 'attacker-service',
                environment: 'attacker-environment',
            },
            h.context(`Bearer ${token}`)
        )

        expect(h.service.resolveForWorkload).toHaveBeenCalledWith({
            projectId: 'project-from-token',
            serviceId: 'service-from-token',
            environment: 'production-token',
        })
        expect(result).toMatchObject({
            deploymentId: 'deployment-from-token',
            serviceId: 'service-from-token',
            projectId: 'project-from-token',
            environment: 'production-token',
            environmentId: 'env-1',
            environmentName: 'Production',
            environmentKind: 'stable',
            variables: [
                {
                    key: 'PUBLIC_URL',
                    source: 'environment',
                    scope: 'runtime',
                    secret: false,
                    value: 'https://app.test',
                },
                {
                    key: 'BOTH_FLAG',
                    source: 'service',
                    scope: 'both',
                    secret: false,
                    value: 'enabled',
                },
                {
                    key: 'API_SECRET',
                    source: 'environment',
                    scope: 'runtime',
                    secret: true,
                    value: null,
                },
            ],
        })
        expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false)
        expect(JSON.stringify(result)).not.toContain(
            'secret-plaintext-must-not-leak'
        )
        expect(JSON.stringify(result)).not.toContain('build-only-value')
        expect(JSON.stringify(result)).not.toContain('attacker')
    })
})
