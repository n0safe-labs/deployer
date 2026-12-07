import { describe, expect, it } from 'vitest'

import {
    defaultRunner,
    describeRunner,
    runnerProblems,
    runnerSupports,
} from './runner'

const base = {
    stateful: false,
    scalesToZero: false,
    staticSite: false,
    healthPath: '/',
}

describe('the runner a primitive starts with', () => {
    it('runs a web process as a long-running service with an http health check', () => {
        const runner = defaultRunner({ ...base, processType: 'web' })
        expect(runner).toMatchObject({
            kind: 'service',
            engine: 'auto',
            restart: 'on-failure',
            health: { type: 'http', path: '/' },
        })
    })

    it('runs a cron on a schedule and a release job to completion, with no restart and no probe', () => {
        expect(
            defaultRunner({ ...base, processType: 'cron', healthPath: '' })
        ).toMatchObject({
            kind: 'schedule',
            restart: 'never',
            health: { type: 'none' },
        })
        expect(
            defaultRunner({ ...base, processType: 'release', healthPath: '' })
        ).toMatchObject({ kind: 'job', restart: 'never' })
    })

    it('makes a function a function and a static site a static server, whatever the process type', () => {
        expect(
            defaultRunner({ ...base, processType: 'web', scalesToZero: true })
                .kind
        ).toBe('function')
        expect(
            defaultRunner({ ...base, processType: 'web', staticSite: true })
                .kind
        ).toBe('static')
    })

    it('gives a stateful component longer to stop', () => {
        expect(
            defaultRunner({ ...base, processType: 'web', stateful: true })
                .graceSeconds
        ).toBeGreaterThan(
            defaultRunner({ ...base, processType: 'web' }).graceSeconds
        )
    })
})

describe('what each kind of runner can have', () => {
    it('gives a function no restart or volume, a schedule no probe, a static server no command', () => {
        expect(runnerSupports('function')).toMatchObject({
            restart: false,
            volumes: false,
            health: true,
        })
        expect(runnerSupports('schedule')).toMatchObject({
            health: false,
            volumes: true,
        })
        expect(runnerSupports('static')).toMatchObject({ command: false })
        expect(runnerSupports('service')).toMatchObject({
            command: true,
            health: true,
            restart: true,
            volumes: true,
        })
    })
})

describe('checking a runner', () => {
    it('needs a command for a scheduled run or a job, but not for a service', () => {
        expect(
            runnerProblems(
                defaultRunner({ ...base, processType: 'cron', healthPath: '' })
            ).join(' ')
        ).toMatch(/command it runs/)
        expect(
            runnerProblems(defaultRunner({ ...base, processType: 'web' }))
        ).toEqual([])
        expect(
            runnerProblems({
                ...defaultRunner({
                    ...base,
                    processType: 'cron',
                    healthPath: '',
                }),
                entrypoint: 'sh -c',
            })
        ).toEqual([])
    })

    it('rejects a health check whose timeout is not shorter than its interval', () => {
        const runner = defaultRunner({ ...base, processType: 'web' })
        const bad = {
            ...runner,
            health: { ...runner.health, intervalSeconds: 5, timeoutSeconds: 5 },
        }
        expect(runnerProblems(bad).join(' ')).toMatch(
            /shorter than its interval/
        )
    })

    it('rejects a relative health path, an exec probe with no command and bad limits', () => {
        const runner = defaultRunner({ ...base, processType: 'web' })
        expect(
            runnerProblems({
                ...runner,
                health: { ...runner.health, path: 'health' },
            }).join(' ')
        ).toMatch(/starts with \//)
        expect(
            runnerProblems({
                ...runner,
                health: { ...runner.health, type: 'exec' },
            }).join(' ')
        ).toMatch(/command that checks/)
        expect(
            runnerProblems({ ...runner, cpu: 'lots', memory: 'huge' })
        ).toHaveLength(2)
    })

    it('rejects a relative or repeated volume path', () => {
        const runner = defaultRunner({ ...base, processType: 'web' })
        expect(
            runnerProblems({
                ...runner,
                volumes: [{ mountPath: 'data', sizeGiB: 5, persistent: true }],
            }).join(' ')
        ).toMatch(/absolute path/)
        const twice = [
            { mountPath: '/data', sizeGiB: 5, persistent: true },
            { mountPath: '/data', sizeGiB: 5, persistent: false },
        ]
        expect(runnerProblems({ ...runner, volumes: twice }).join(' ')).toMatch(
            /same path/
        )
    })

    it('ignores health settings that do not apply to the kind', () => {
        const runner = defaultRunner({
            ...base,
            processType: 'cron',
            healthPath: '',
        })
        expect(
            runnerProblems({
                ...runner,
                command: 'run',
                health: { ...runner.health, type: 'http', path: 'bad' },
            })
        ).toEqual([])
    })
})

describe('the runner in words', () => {
    it('reads like a sentence', () => {
        expect(
            describeRunner(defaultRunner({ ...base, processType: 'web' }))
        ).toBe('Long-running service, restarts after a crash, checks GET /')
        expect(
            describeRunner(
                defaultRunner({ ...base, processType: 'cron', healthPath: '' })
            )
        ).toBe(
            'Scheduled run, on the schedule 0 3 * * *, a busy run is skipped'
        )
        expect(
            describeRunner({
                ...defaultRunner({ ...base, processType: 'web' }),
                engine: 'swarm',
            })
        ).toBe(
            'Long-running service, on Swarm, restarts after a crash, checks GET /'
        )
    })
})
