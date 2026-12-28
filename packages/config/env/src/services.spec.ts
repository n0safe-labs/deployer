import { describe, expect, it } from 'vitest'

import {
    API_SERVICE_NAMES,
    WORKER_SCOPES,
    WORKER_SERVICES,
    apiServiceName,
    apiServicePort,
    apiServiceUrl,
    workerServiceName,
    workerServicePort,
} from './services'

/**
 * The catalog is read by BOTH the API tier and `apps/setup`, which cannot import
 * each other — so the naming and override rules are the only thing keeping the
 * name a service is scheduled under and the name the BFF dials identical. A drift
 * here is an `ENOTFOUND` on every call, on a tier that reports healthy.
 */
describe('apiServiceName', () => {
    it('is svc-<name> with no prefix', () => {
        expect(apiServiceName('project')).toBe('svc-project')
        expect(apiServiceName('project', '')).toBe('svc-project')
        expect(apiServiceName('project', null)).toBe('svc-project')
        expect(apiServiceName('project', undefined)).toBe('svc-project')
    })

    it('applies a prefix, including for the BFF (not an ApiServiceName)', () => {
        expect(apiServiceName('project', 'acme')).toBe('svc-project-acme')
        expect(apiServiceName('bff', 'acme')).toBe('svc-bff-acme')
        expect(apiServiceName('bff')).toBe('svc-bff')
    })

    it('is the host apiServiceUrl dials', () => {
        expect(apiServiceUrl('project')).toBe(
            `http://${apiServiceName('project')}:${String(apiServicePort('project'))}`
        )
    })
})

describe('apiServicePort', () => {
    it('is the catalog port, so the scheduler and the BFF cannot disagree', () => {
        expect(API_SERVICE_NAMES).toContain('node-agent')
        expect(API_SERVICE_NAMES).toContain('jobs')
        expect(API_SERVICE_NAMES).toContain('agent')
        expect(apiServicePort('node-agent')).toBe(3106)
        expect(apiServicePort('jobs')).toBe(3107)
        expect(apiServicePort('agent')).toBe(3114)
        expect(apiServicePort('project')).toBe(3103)
    })
})

describe('worker service catalog', () => {
    it('assigns ports 3108-3111 by scope and keeps workers out of API_SERVICES', () => {
        expect(WORKER_SCOPES).toEqual([
            'execution',
            'delivery',
            'maintenance',
            'reconciliation',
        ])
        expect(workerServicePort('execution')).toBe(3108)
        expect(workerServicePort('delivery')).toBe(3109)
        expect(workerServicePort('maintenance')).toBe(3110)
        expect(workerServicePort('reconciliation')).toBe(3111)
        expect(API_SERVICE_NAMES).not.toContain('execution-worker')
        expect(API_SERVICE_NAMES).not.toContain('reconciliation-worker')
    })

    it('derives the service name with the shared prefix rule', () => {
        expect(workerServiceName('execution')).toBe('svc-execution-worker')
        expect(workerServiceName('delivery', 'acme')).toBe(
            'svc-delivery-worker-acme'
        )
        expect(workerServiceName('reconciliation', null)).toBe(
            'svc-reconciliation-worker'
        )
    })

    it('names each standalone worker package, image key and env vars', () => {
        const expected = {
            'execution-worker': {
                packageName: '@deployer/worker-execution',
                imageKey: 'workerExecution',
                imageEnv: 'DEPLOYER_WORKER_EXECUTION_IMAGE',
                versionEnv: 'DEPLOYER_WORKER_EXECUTION_VERSION',
            },
            'delivery-worker': {
                packageName: '@deployer/worker-delivery',
                imageKey: 'workerDelivery',
                imageEnv: 'DEPLOYER_WORKER_DELIVERY_IMAGE',
                versionEnv: 'DEPLOYER_WORKER_DELIVERY_VERSION',
            },
            'maintenance-worker': {
                packageName: '@deployer/worker-maintenance',
                imageKey: 'workerMaintenance',
                imageEnv: 'DEPLOYER_WORKER_MAINTENANCE_IMAGE',
                versionEnv: 'DEPLOYER_WORKER_MAINTENANCE_VERSION',
            },
            'reconciliation-worker': {
                packageName: '@deployer/worker-reconciliation',
                imageKey: 'workerReconciliation',
                imageEnv: 'DEPLOYER_WORKER_RECONCILIATION_IMAGE',
                versionEnv: 'DEPLOYER_WORKER_RECONCILIATION_VERSION',
            },
        } as const
        for (const [name, entry] of Object.entries(expected)) {
            expect(
                WORKER_SERVICES[name as keyof typeof WORKER_SERVICES]
            ).toMatchObject(entry)
        }
    })
})
