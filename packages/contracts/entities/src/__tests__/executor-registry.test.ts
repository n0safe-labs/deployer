import { describe, expect, it } from 'vitest'
import {
    SERVICE_PROVIDER_TYPES,
    SERVICE_RUNNER_TYPES,
} from '@deployer/contracts-common'

import {
    DEPLOYMENT_BUILDER_KINDS,
    DEPLOYMENT_PROVIDER_KINDS,
    RUNTIME_RUNNER_KINDS,
    deploymentRunnerKindSchema,
} from '@/entities/deployment/kinds.schema'
import {
    SERVICE_PROVIDER_EXECUTIONS,
    SERVICE_RUNNER_EXECUTIONS,
    isServiceProviderOffered,
    isServiceRunnerOffered,
} from '@/entities/service.schema'

/**
 * PROJ-041 — the service vocabulary must not name a value the deploy pipeline cannot run.
 *
 * The service entity stores `builderId`/`providerId` from its own two enums. Those enums
 * once offered `kubernetes`, `nomad`, `worker-runtime`, `static`, `mock` and `bitbucket`,
 * none of which the runtime dispatches: they were stored and then deployed as an ordinary
 * docker container (or refused only at trigger time). The registry classifies every value
 * once; these assertions are what keeps the classification honest, so adding an enum value
 * cannot silently inherit "deploys as docker".
 */

const runnerEntries = Object.entries(SERVICE_RUNNER_EXECUTIONS)
const providerEntries = Object.entries(SERVICE_PROVIDER_EXECUTIONS)

describe('service executor registry (PROJ-041)', () => {
    it('decides exactly the stored runner ids, one entry each', () => {
        expect(runnerEntries.map(([id]) => id).sort()).toEqual(
            [...SERVICE_RUNNER_TYPES].sort()
        )
    })

    it('decides exactly the stored provider ids, one entry each', () => {
        expect(providerEntries.map(([id]) => id).sort()).toEqual(
            [...SERVICE_PROVIDER_TYPES].sort()
        )
    })

    it('maps an executable runner only to kinds the runtime dispatches', () => {
        for (const [id, execution] of runnerEntries) {
            if (execution.status !== 'executable') continue
            if (execution.builder !== null) {
                expect(
                    DEPLOYMENT_BUILDER_KINDS as readonly string[],
                    `runner '${id}' names builder '${execution.builder}'`
                ).toContain(execution.builder)
            }
            if (execution.runner !== null) {
                expect(
                    RUNTIME_RUNNER_KINDS as readonly string[],
                    `runner '${id}' names runner '${execution.runner}'`
                ).toContain(execution.runner)
            }
        }
    })

    it('maps an executable provider only to a source kind the pipeline has', () => {
        for (const [id, execution] of providerEntries) {
            if (execution.status !== 'executable') continue
            expect(
                DEPLOYMENT_PROVIDER_KINDS as readonly string[],
                `provider '${id}' names source '${execution.provider}'`
            ).toContain(execution.provider)
        }
    })

    it('gives every unavailable value a reason and no half mapping', () => {
        for (const [id, execution] of runnerEntries) {
            if (execution.status !== 'unavailable') continue
            expect(
                execution.reason.length,
                `reason for '${id}'`
            ).toBeGreaterThan(0)
            expect(execution).not.toHaveProperty('builder')
            expect(execution).not.toHaveProperty('runner')
        }
        for (const [id, execution] of providerEntries) {
            if (execution.status !== 'unavailable') continue
            expect(
                execution.reason.length,
                `reason for '${id}'`
            ).toBeGreaterThan(0)
            expect(execution).not.toHaveProperty('provider')
        }
    })

    it('points every alias at a canonical id with the same execution', () => {
        for (const [id, execution] of runnerEntries) {
            if (execution.status !== 'executable' || execution.aliasOf === null)
                continue
            const target = SERVICE_RUNNER_EXECUTIONS[execution.aliasOf]
            expect(target.status, `alias '${id}' target`).toBe('executable')
            if (target.status !== 'executable') continue
            expect(target.aliasOf, `alias '${id}' chain`).toBeNull()
            expect({
                builder: target.builder,
                runner: target.runner,
            }).toEqual({ builder: execution.builder, runner: execution.runner })
        }
        for (const [id, execution] of providerEntries) {
            if (execution.status !== 'executable' || execution.aliasOf === null)
                continue
            const target = SERVICE_PROVIDER_EXECUTIONS[execution.aliasOf]
            expect(target.status, `alias '${id}' target`).toBe('executable')
            if (target.status !== 'executable') continue
            expect(target.aliasOf, `alias '${id}' chain`).toBeNull()
            expect(target.provider).toBe(execution.provider)
        }
    })

    it('refuses the runner ids the deploy pipeline has no executor for', () => {
        for (const id of ['worker-runtime', 'mock'] as const) {
            expect(
                SERVICE_RUNNER_EXECUTIONS[id].status,
                `runner '${id}' must not be offered`
            ).toBe('unavailable')
        }
    })

    it('refuses the provider ids with no source resolver', () => {
        expect(SERVICE_PROVIDER_EXECUTIONS.bitbucket.status).toBe('unavailable')
    })

    it('offers exactly the canonical ids that have an executor', () => {
        expect(
            SERVICE_RUNNER_TYPES.filter((id) => isServiceRunnerOffered(id))
        ).toEqual(['manual', 'compose', 'kubernetes', 'nomad', 'static'])
        expect(
            SERVICE_PROVIDER_TYPES.filter((id) => isServiceProviderOffered(id))
        ).toEqual(['github', 'gitlab', 'gitea', 'container-registry'])
    })

    it('reports the Kubernetes and Nomad runners executable with their own runner kind', () => {
        expect(SERVICE_RUNNER_EXECUTIONS.kubernetes).toEqual({
            status: 'executable',
            builder: null,
            runner: 'kubernetes',
            aliasOf: null,
        })
        expect(SERVICE_RUNNER_EXECUTIONS.nomad).toEqual({
            status: 'executable',
            builder: null,
            runner: 'nomad',
            aliasOf: null,
        })
    })

    it('keeps the runner vocabulary a single list', () => {
        expect([...deploymentRunnerKindSchema.options].sort()).toEqual(
            [...RUNTIME_RUNNER_KINDS].sort()
        )
    })
})
