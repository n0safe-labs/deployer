import { describe, expect, it } from 'vitest'

import { runCheckTasks, type CheckTask } from './checks'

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

    it('rejects unsafe concurrency values', async () => {
        await expect(runCheckTasks('/repo', [], 5)).rejects.toThrow(
            'between 1 and 4'
        )
    })
})
