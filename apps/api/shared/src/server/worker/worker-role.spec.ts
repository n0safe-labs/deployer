import { describe, expect, it } from 'vitest'

import {
    WORKER_SCOPES,
    isWorkerProcess,
    isWorkerScope,
    workerRole,
} from './worker-role'

describe('worker role', () => {
    it('lists the worker scopes in the canonical order', () => {
        expect(WORKER_SCOPES).toEqual([
            'execution',
            'delivery',
            'maintenance',
            'reconciliation',
        ])
    })

    it('recognizes only the exact worker role and scope', () => {
        const worker = {
            DEPLOYER_PROCESS_ROLE: 'worker',
            DEPLOYER_WORKER_SCOPE: 'execution',
        }

        expect(isWorkerProcess('execution', worker)).toBe(true)
        expect(isWorkerProcess('delivery', worker)).toBe(false)
        expect(
            isWorkerProcess('execution', {
                ...worker,
                DEPLOYER_PROCESS_ROLE: 'api',
            })
        ).toBe(false)
        expect(
            isWorkerProcess('execution', {
                ...worker,
                DEPLOYER_PROCESS_ROLE: undefined,
            })
        ).toBe(false)
        expect(isWorkerProcess('execution', {})).toBe(false)
        expect(
            isWorkerProcess('execution', { DEPLOYER_PROCESS_ROLE: 'worker' })
        ).toBe(false)
        expect(
            isWorkerProcess('execution', {
                DEPLOYER_PROCESS_ROLE: 'Worker',
                DEPLOYER_WORKER_SCOPE: 'execution',
            })
        ).toBe(false)
    })

    it('checks worker scope names', () => {
        for (const scope of WORKER_SCOPES) {
            expect(isWorkerScope(scope)).toBe(true)
        }
        expect(isWorkerScope('other')).toBe(false)
        expect(isWorkerScope(undefined)).toBe(false)
    })

    it('derives the role and a valid worker scope', () => {
        expect(
            workerRole({
                DEPLOYER_PROCESS_ROLE: 'worker',
                DEPLOYER_WORKER_SCOPE: 'delivery',
            })
        ).toEqual({ role: 'worker', scope: 'delivery' })
        expect(
            workerRole({
                DEPLOYER_PROCESS_ROLE: 'worker',
                DEPLOYER_WORKER_SCOPE: 'bogus',
            })
        ).toEqual({ role: 'worker', scope: null })
        expect(
            workerRole({
                DEPLOYER_PROCESS_ROLE: 'worker',
            })
        ).toEqual({ role: 'worker', scope: null })
        expect(
            workerRole({
                DEPLOYER_PROCESS_ROLE: 'api',
                DEPLOYER_WORKER_SCOPE: 'execution',
            })
        ).toEqual({ role: 'api', scope: null })
        expect(workerRole({})).toEqual({ role: 'api', scope: null })
    })
})
