import { describe, expect, it } from 'vitest'

import {
    bffWorkerTaskRunInputSchema,
    bffWorkerTaskRunOutputSchema,
    bffWorkerTaskSchema,
    bffWorkerTasksContract,
} from './worker-tasks'

const TASKS = [
    'backups-tick',
    'platform-audit-retention-run',
    'metrics-sample',
    'alerts-evaluate',
] as const

describe('bff worker tasks contract', () => {
    it('accepts every worker task', () => {
        for (const task of TASKS) {
            expect(bffWorkerTaskSchema.parse(task)).toBe(task)
            expect(bffWorkerTaskRunInputSchema.parse({ task })).toEqual({
                task,
            })
        }
    })

    it('rejects an unknown worker task', () => {
        expect(() => bffWorkerTaskSchema.parse('unknown-task')).toThrow()
        expect(() =>
            bffWorkerTaskRunInputSchema.parse({ task: 'unknown-task' })
        ).toThrow()
    })

    it('requires a task in the run input', () => {
        expect(() => bffWorkerTaskRunInputSchema.parse({})).toThrow()
        expect(
            bffWorkerTaskRunInputSchema.parse({ task: 'metrics-sample', x: 1 })
        ).toEqual({ task: 'metrics-sample' })
    })

    it('parses the run output shape', () => {
        expect(
            bffWorkerTaskRunOutputSchema.parse({ result: { ok: true } })
        ).toEqual({ result: { ok: true } })
        expect(bffWorkerTaskRunOutputSchema.parse({ result: null })).toEqual({
            result: null,
        })
        expect(() => bffWorkerTaskRunOutputSchema.parse({})).toThrow()
    })

    it('exposes exactly the run procedure', () => {
        expect(Object.keys(bffWorkerTasksContract)).toEqual(['run'])
    })
})
