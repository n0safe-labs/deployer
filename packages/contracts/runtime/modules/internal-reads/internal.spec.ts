import { describe, expect, it } from 'vitest'

import { runtimeInternalReadsContract } from './index'

type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
    readonly tags?: readonly string[]
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`.replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

describe('runtime internal reads contract mapping', () => {
    it('pins the peer-only operations to the reads prefix', () => {
        const contractMeta = (
            runtimeInternalReadsContract.deploymentsByIds as unknown as {
                '~orpc': {
                    meta: { '~openapi'?: OpenApiMeta }
                }
            }
        )['~orpc'].meta['~openapi']

        expect(contractMeta?.prefix).toBe('/internal/runtime/reads')
        expect(contractMeta?.tags).toEqual(['Runtime internal reads'])
    })

    it('exposes exactly the internal read operations', () => {
        expect(Object.keys(runtimeInternalReadsContract)).toEqual([
            'deploymentsByIds',
            'latestDeploymentsByService',
            'deploymentsInRange',
            'rollbacksInRange',
            'deploymentStatsByService',
            'latestSuccessfulDeploymentAt',
            'environmentDeploymentStatuses',
            'latestSuccessfulEnvironmentByService',
            'containerServiceMap',
            'deploymentRouteFacts',
            'deploymentAccessRouteFacts',
            'deploymentEventContext',
            'schedulesByServiceIds',
            'encryptedColumnKeyCounts',
        ])
    })

    it('maps every operation to a route under the reads prefix', () => {
        const meta = (
            runtimeInternalReadsContract.deploymentsByIds as unknown as {
                '~orpc': {
                    meta: { '~openapi'?: OpenApiMeta }
                }
            }
        )['~orpc'].meta['~openapi']

        expect(
            routes(runtimeInternalReadsContract, meta?.prefix).sort()
        ).toEqual([
            'POST /internal/runtime/reads/deployments/access-route-facts',
            'POST /internal/runtime/reads/deployments/by-ids',
            'POST /internal/runtime/reads/deployments/container-service-map',
            'POST /internal/runtime/reads/deployments/environment-statuses',
            'POST /internal/runtime/reads/deployments/event-context',
            'POST /internal/runtime/reads/deployments/in-range',
            'POST /internal/runtime/reads/deployments/latest-by-service',
            'POST /internal/runtime/reads/deployments/latest-successful-at',
            'POST /internal/runtime/reads/deployments/latest-successful-environment-by-service',
            'POST /internal/runtime/reads/deployments/route-facts',
            'POST /internal/runtime/reads/deployments/stats-by-service',
            'POST /internal/runtime/reads/encrypted-column-key-counts',
            'POST /internal/runtime/reads/rollbacks/in-range',
            'POST /internal/runtime/reads/schedules/by-service-ids',
        ])
    })
})
