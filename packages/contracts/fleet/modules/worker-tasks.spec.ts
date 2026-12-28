import { describe, expect, it } from 'vitest'

import {
    fleetWorkerTaskRunInputSchema,
    fleetWorkerTaskRunOutputSchema,
    fleetWorkerTaskSchema,
    fleetWorkerTasksContract,
} from './worker-tasks'

const TASKS = [
    'status-checks-sweep',
    'preview-ttl-sweep',
    'certificate-inventory-refresh',
    'ingress-dns-reconcile',
    'mesh-health-tick',
    'node-inventory-sync',
    'node-evacuation-sweep',
    'preview-cleanup-sweep',
    'preview-orphan-gc',
] as const

describe('fleet worker tasks contract', () => {
    it('accepts every worker task', () => {
        for (const task of TASKS) {
            expect(fleetWorkerTaskSchema.parse(task)).toBe(task)
            expect(fleetWorkerTaskRunInputSchema.parse({ task })).toEqual({
                task,
            })
        }
    })

    it('rejects an unknown worker task', () => {
        expect(() => fleetWorkerTaskSchema.parse('unknown-task')).toThrow()
        expect(() =>
            fleetWorkerTaskRunInputSchema.parse({ task: 'unknown-task' })
        ).toThrow()
    })

    it('requires a task in the run input', () => {
        expect(() => fleetWorkerTaskRunInputSchema.parse({})).toThrow()
        expect(
            fleetWorkerTaskRunInputSchema.parse({
                task: 'mesh-health-tick',
                x: 1,
            })
        ).toEqual({ task: 'mesh-health-tick' })
    })

    it('parses the run output shape', () => {
        expect(
            fleetWorkerTaskRunOutputSchema.parse({ result: { ok: true } })
        ).toEqual({ result: { ok: true } })
        expect(fleetWorkerTaskRunOutputSchema.parse({ result: null })).toEqual({
            result: null,
        })
        expect(() => fleetWorkerTaskRunOutputSchema.parse({})).toThrow()
    })

    it('exposes exactly the run procedure', () => {
        expect(Object.keys(fleetWorkerTasksContract)).toEqual(['run'])
    })
})
