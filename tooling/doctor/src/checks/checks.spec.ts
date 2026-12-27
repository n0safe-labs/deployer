import { describe, expect, it } from 'vitest'

import { integrationTasks, runCheckTasks, type CheckTask } from './checks'

describe('doctor check scheduler', () => {
    it('runs tasks with bounded concurrency and keeps result order stable', async () => {
        const tasks: CheckTask[] = [
            { group: 'nest', script: 'one' },
            { group: 'web', script: 'two' },
            { group: 'docs', script: 'three' },
            { group: 'infra', script: 'four' },
        ]
        let active = 0
        let peak = 0

        const results = await runCheckTasks(
            '/repo',
            tasks,
            2,
            async (_root, task) => {
                active += 1
                peak = Math.max(peak, active)
                await new Promise((resolve) => setTimeout(resolve, 5))
                active -= 1
                return {
                    task,
                    exitCode: 0,
                    stdout: '',
                    stderr: '',
                }
            }
        )

        expect(peak).toBe(2)
        expect(results.map((result) => result.task.script)).toEqual([
            'one',
            'two',
            'three',
            'four',
        ])
    })


    it('keeps the integration gates on their original distinct base refs', () => {
        const tasks = integrationTasks('pull-request-base-sha')
        expect(tasks.map((task) => task.script)).toEqual([
            'check:protocol-drift',
            'test:runtime-protocol',
            'test:runtime-conformance',
            'check:runtime-raw-protocol',
            'docs:api:check:runtime',
            'check:migrations-expand-contract',
            'check:docs-same-change',
        ])
        expect(tasks[5]?.args).toEqual([
            '--',
            '--base',
            'origin/rewrite-v3',
        ])
        expect(tasks[6]?.args).toEqual([
            '--',
            '--base',
            'pull-request-base-sha',
        ])
    })

    it('stops after the first failure when fail-fast mode is enabled', async () => {
        const tasks: CheckTask[] = [
            { group: 'integration', script: 'first' },
            { group: 'integration', script: 'broken' },
            { group: 'integration', script: 'not-run' },
        ]
        const executed: string[] = []

        const results = await runCheckTasks(
            '/repo',
            tasks,
            1,
            (_root, task) => {
                executed.push(task.script)
                return Promise.resolve({
                    task,
                    exitCode: task.script === 'broken' ? 1 : 0,
                    stdout: '',
                    stderr: '',
                })
            },
            true
        )

        expect(executed).toEqual(['first', 'broken'])
        expect(results.map((result) => result.task.script)).toEqual([
            'first',
            'broken',
        ])
    })

    it('rejects unsafe concurrency values', async () => {
        await expect(runCheckTasks('/repo', [], 5)).rejects.toThrow(
            'between 1 and 4'
        )
    })
})
