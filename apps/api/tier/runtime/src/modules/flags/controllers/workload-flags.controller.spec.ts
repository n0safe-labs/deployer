import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

import { WorkloadFlagsService } from '../services/workload-flags.service'

import { WorkloadFlagsController } from './workload-flags.controller'

const WORKLOAD_KEY = 'tier-runtime-flags-test-key'
const NOW = Math.floor(Date.now() / 1000)
const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

function mint(scopes: readonly string[], project = 'project-1'): string {
    const payload = {
        aud: 'deployer-runtime',
        sub: 'service-1',
        deployment: 'deployment-1',
        project,
        environment: 'production',
        scopes,
        iat: NOW - 10,
        exp: NOW + 3600,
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
        Effect.succeed(purpose === 'workload' ? [WORKLOAD_KEY] : []),
    ring: () => Effect.succeed(null),
}

const evaluation = {
    evaluations: [
        {
            key: 'new-ui',
            value: true,
            kind: 'boolean' as const,
            source: 'flag' as const,
            reason: 'matched' as const,
            flagId: 'flag-1',
            scopeKind: 'service' as const,
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

function harness() {
    const service = {
        evaluateForWorkload: vi.fn(() => Effect.succeed(evaluation)),
    }
    const context = (authorization?: string) => ({
        ...(authorization === undefined
            ? {}
            : { request: { headers: { authorization } } }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PurposeSecrets, secrets),
                Context.add(WorkloadFlagsService, service as never)
            )
        ),
    })
    return { controller: new WorkloadFlagsController(), service, context }
}

describe('WorkloadFlagsController', () => {
    const audit = auditController(
        new WorkloadFlagsController(),
        'workloadFlags'
    )

    it('declares exactly one delegated access reason on its procedure', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(['workloadFlags.flags'])
        expect(audit.delegated).toHaveLength(1)
        expect(audit.delegated[0]?.reason.trim()).not.toBe('')
    })

    it('refuses a missing or invalid token before running the handler', async () => {
        const h = harness()

        await expect(
            callProcedure(h.controller.flags(), { query: {} }, h.context())
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                h.controller.flags(),
                { query: {} },
                h.context('Bearer not-a-token')
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(h.service.evaluateForWorkload).not.toHaveBeenCalled()
    })

    it('refuses a token without the flags.read scope', async () => {
        const h = harness()
        const token = mint(['identity', 'jobs.read'])

        await expect(
            callProcedure(
                h.controller.flags(),
                { query: {} },
                h.context(`Bearer ${token}`)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.service.evaluateForWorkload).not.toHaveBeenCalled()
    })

    it('takes identity from the token and only keys/subjectId from the query', async () => {
        const h = harness()
        const token = mint(['flags.read'], 'project-from-token')

        const result = await callProcedure(
            h.controller.flags(),
            { query: { keys: 'a,b', subjectId: 'subject-7' } },
            h.context(`Bearer ${token}`)
        )

        expect(result).toEqual(evaluation)
        expect(h.service.evaluateForWorkload).toHaveBeenCalledWith({
            projectId: 'project-from-token',
            serviceId: 'service-1',
            environment: 'production',
            keys: 'a,b',
            subjectId: 'subject-7',
        })
    })

    it('omits optional query fields when they are absent', async () => {
        const h = harness()
        const token = mint(['flags.read'])

        await callProcedure(
            h.controller.flags(),
            { query: {} },
            h.context(`Bearer ${token}`)
        )

        expect(h.service.evaluateForWorkload).toHaveBeenCalledWith({
            projectId: 'project-1',
            serviceId: 'service-1',
            environment: 'production',
        })
    })
})
