import { describe, expect, it } from 'vitest'
import {
    SERVICE_PROVIDER_TYPES,
    SERVICE_RUNNER_TYPES,
    type ServiceProviderType,
    type ServiceRunnerType,
} from '@deployer/contracts-common'

import {
    builderExecutorIssues,
    providerExecutorIssues,
    serviceConfigIssues,
} from './service-config-validation'

/**
 * PROJ-041 — the write path refuses what the deploy pipeline cannot execute.
 *
 * The service entity's `builderId`/`providerId` enums still contain values from before the
 * runtime existed (`kubernetes`, `nomad`, `worker-runtime`, `static`, `mock`, `bitbucket`).
 * Removing them would rewrite a persisted enum, so the contract keeps accepting them for
 * rows already stored and the write path refuses a NEW one, naming the missing executor.
 * The classification lives in `SERVICE_RUNNER_EXECUTIONS` / `SERVICE_PROVIDER_EXECUTIONS`
 * (`@deployer/contracts-entities`); these assertions pin that this gate follows it.
 */

const unavailableProviders = SERVICE_PROVIDER_TYPES.filter(
    (id) => providerExecutorIssues(id) !== null
)
const unavailableRunners = SERVICE_RUNNER_TYPES.filter(
    (id) => builderExecutorIssues(id) !== null
)

describe('service executor gate (PROJ-041)', () => {
    it('refuses every provider id with no source resolver', () => {
        expect([...unavailableProviders]).toEqual(['bitbucket'])
    })

    it('refuses every runner id with no executor', () => {
        expect([...unavailableRunners].sort()).toEqual([
            'kubernetes',
            'mock',
            'nomad',
            'static',
            'worker-runtime',
        ])
    })

    it('carries the runtime gap as the refusal reason', () => {
        const issue = builderExecutorIssues('static')
        expect(issue?.field).toBe('builderId')
        expect(issue?.issues[0]).toContain('DEPLOY-039')

        const providerIssue = providerExecutorIssues('bitbucket')
        expect(providerIssue?.field).toBe('providerId')
        expect(providerIssue?.issues[0]).toContain('DEPLOY-036')
    })

    it('accepts the runner ids the pipeline executes', () => {
        for (const id of ['manual', 'compose', 'orchestrator'] as const) {
            expect(builderExecutorIssues(id), `runner '${id}'`).toBeNull()
        }
    })

    it('reports the executor issue on create, for the root and the children', () => {
        const base = {
            providerId: 'github' as ServiceProviderType,
            providerConfig: null,
            builderId: 'manual' as ServiceRunnerType,
            builderConfig: null,
        }
        expect(serviceConfigIssues(base)).toEqual([])

        const parent = serviceConfigIssues({ ...base, builderId: 'nomad' })
        expect(parent.map((issue) => issue.field)).toEqual(['builderId'])

        const child = serviceConfigIssues({
            ...base,
            children: [{ ...base, providerId: 'bitbucket' }],
        })
        expect(child.map((issue) => issue.field)).toEqual(['providerId'])
    })
})
