import { Effect, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'
import type {
    CreateContainerOptions,
    DockerEngineShape,
} from '@deployer/docker'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import {
    buildInstallContainerOptions,
    InstallJobFailed,
    InstallJobService,
    type InstallJobRunInput,
} from './install-job.service'

const PASSWORD = 'Sup3r-secret-pw!'
const DB_PASSWORD = 'db-pass-777'
const INPUT: InstallJobRunInput = {
    databaseUrl: `postgres://app:${DB_PASSWORD}@compose-global-db:5432/deployer`,
    adminName: 'Ada',
    adminEmail: 'ada@example.com',
    adminPassword: PASSWORD,
}

const json = (value: unknown): string => JSON.stringify(value)

const SUCCESS = [
    'bun banner (noise)',
    json({ type: 'step', id: 'ensure_empty', status: 'in_progress' }),
    json({ type: 'step', id: 'ensure_empty', status: 'completed' }),
    json({ type: 'step', id: 'run_migrations', status: 'in_progress' }),
    json({ type: 'log', stepId: 'run_migrations', line: '12 applied' }),
    json({ type: 'step', id: 'run_migrations', status: 'completed' }),
    json({ type: 'step', id: 'seed_initial_data', status: 'completed' }),
    json({ type: 'done' }),
]

interface FakeOptions {
    exitCode?: number
    stdout?: string[]
    createError?: string
    startError?: string
    waitNever?: boolean
    streamError?: boolean
}

function fakeEngine(options: FakeOptions = {}) {
    const calls: string[] = []
    const created: CreateContainerOptions[] = []
    const lines = options.stdout ?? SUCCESS

    const engine = {
        containers: {
            create: (create: CreateContainerOptions) =>
                Effect.gen(function* () {
                    calls.push('create')
                    created.push(create)
                    if (options.createError !== undefined)
                        return yield* Effect.fail(
                            new Error(options.createError)
                        )
                    return { id: 'job-1' }
                }),
            start: (id: string) =>
                Effect.gen(function* () {
                    calls.push(`start:${id}`)
                    if (options.startError !== undefined)
                        return yield* Effect.fail(new Error(options.startError))
                }),
            wait: (id: string) => {
                calls.push(`wait:${id}`)
                return options.waitNever === true
                    ? Effect.never
                    : Effect.succeed(options.exitCode ?? 0)
            },
            removeIfExists: (id: string) =>
                Effect.sync(() => {
                    calls.push(`remove:${id}`)
                }),
        },
        logs: {
            stream: () =>
                options.streamError === true
                    ? Stream.fail(new Error('connection dropped'))
                    : Stream.fromIterable(lines),
            read: () => Effect.succeed(lines.join('\n')),
        },
    } as unknown as DockerEngineShape

    return { engine, calls, created }
}

function make(
    options: FakeOptions = {},
    env: Record<string, string> = { DEPLOYER_INSTALL_IMAGE: 'identity:test' },
    timeoutMs?: number
) {
    const fake = fakeEngine(options)
    const events: SetupStreamEvent[] = []
    const orchestration = {
        forward: (event: SetupStreamEvent) => {
            events.push(event)
        },
    } as unknown as OrchestrationStreamService['Service']
    const service = new InstallJobService.live(
        fake.engine,
        orchestration,
        env,
        timeoutMs
    )
    return { service, events, ...fake }
}

async function failureOf(promise: Promise<unknown>): Promise<Error> {
    try {
        await promise
    } catch (error) {
        if (error instanceof Error) return error
    }
    throw new Error('expected the call to fail')
}

describe('InstallJobService.run', () => {
    it('creates, starts, waits for and removes the container, in that order', async () => {
        const { service, calls } = make()
        await service.run(INPUT)
        expect(calls).toEqual([
            'create',
            'start:job-1',
            'wait:job-1',
            'remove:job-1',
        ])
    })

    it('passes the inputs in the ENVIRONMENT and the command as the job', async () => {
        const { service, created } = make()
        await service.run(INPUT)
        const [options] = created
        // `--cwd` matters: the image's WORKDIR is `/app`, whose manifest has no
        // `provision` script. Without it the job dies on
        // `error: Script not found "provision"`.
        expect(options?.Cmd).toEqual([
            'bun',
            '--bun',
            // Absolute: the dev and prod images have different WORKDIRs.
            '--cwd=/app/apps/api/tier/identity',
            'run',
            'provision',
        ])
        expect(options?.Image).toBe('identity:test')
        expect(options?.Env).toEqual(
            expect.arrayContaining([
                `INSTALL_DATABASE_URL=${INPUT.databaseUrl}`,
                'INSTALL_ADMIN_NAME=Ada',
                'INSTALL_ADMIN_EMAIL=ada@example.com',
                `INSTALL_ADMIN_PASSWORD=${PASSWORD}`,
            ])
        )
        // Never argv.
        expect(JSON.stringify(options?.Cmd)).not.toContain(PASSWORD)
    })

    it('applies the network and the dependency volume only when configured', async () => {
        const plain = make()
        await plain.service.run(INPUT)
        const plainOptions = plain.created[0]
        expect(plainOptions?.HostConfig?.NetworkMode).toBeUndefined()
        expect(plainOptions?.HostConfig?.Binds).toBeUndefined()
        expect(
            plainOptions?.Env?.some((e) => e.startsWith('WAIT_FOR_DEPS'))
        ).toBe(false)

        const wired = make(
            {},
            {
                DEPLOYER_INSTALL_IMAGE: 'identity:test',
                INSTALL_JOB_NETWORK: 'deployer_default',
                INSTALL_JOB_DEP_OUTPUT_VOLUME: 'dep-output',
                NODE_ENV: 'production',
            }
        )
        await wired.service.run(INPUT)
        const wiredOptions = wired.created[0]
        expect(wiredOptions?.HostConfig?.NetworkMode).toBe('deployer_default')
        expect(wiredOptions?.HostConfig?.Binds).toEqual([
            'dep-output:/app/dep-output:ro',
        ])
        expect(wiredOptions?.Env).toEqual(
            expect.arrayContaining([
                'WAIT_FOR_DEPS=1',
                'DEP_OUTPUT_ROOT=/app/dep-output',
                'NODE_ENV=production',
            ])
        )
    })

    it('bridges the steps and logs onto the stream, and completes only when told to', async () => {
        const { service, events } = make()
        const result = await service.run(INPUT)

        expect(events.some((e) => e.type === 'completed')).toBe(false)
        service.complete(result)

        const types = new Set(events.map((e) => e.type))
        expect(types).toEqual(
            new Set(['step_detail', 'snapshot', 'log', 'completed'])
        )
        const snapshots = events.flatMap((e) =>
            e.type === 'snapshot' ? [e] : []
        )
        const last = snapshots.at(-1)
        expect(last?.steps.map((s) => [s.id, s.status])).toEqual([
            ['provision_database', 'completed'],
            ['ensure_empty', 'completed'],
            ['run_migrations', 'completed'],
            ['seed_initial_data', 'completed'],
            ['register_node', 'completed'],
            ['finalize', 'completed'],
        ])
        expect(
            events.some((e) => e.type === 'log' && e.line === '12 applied')
        ).toBe(true)
        // The completion event comes last: the node is configured and the
        // ingress has converged by the time `complete()` emits it.
        expect(events.at(-1)?.type).toBe('completed')
    })

    it('does not emit `completed` from run(), even on success', async () => {
        const { service, events } = make()
        await service.run(INPUT)

        // The handover still has to call `markDone` and swap the ingress; a
        // terminal here would claim success before the platform is reachable.
        expect(events.some((e) => e.type === 'completed')).toBe(false)
    })

    it('never puts a password in the stream or the logs it builds', async () => {
        const { service, events } = make()
        await service.run(INPUT)
        const text = JSON.stringify(events)
        expect(text).not.toContain(PASSWORD)
        expect(text).not.toContain(DB_PASSWORD)
        // The database host is still visible, for the operator.
        expect(text).toContain('compose-global-db')
    })

    it('fails with the job reason, removes the container and leaks no password', async () => {
        const { service, calls, events } = make({
            exitCode: 1,
            stdout: [
                json({
                    type: 'step',
                    id: 'run_migrations',
                    status: 'in_progress',
                }),
                json({
                    type: 'failed',
                    stepId: 'run_migrations',
                    reason: `could not connect with ${DB_PASSWORD} and ${PASSWORD}`,
                }),
            ],
        })
        const error = await failureOf(service.run(INPUT))

        expect(error).toBeInstanceOf(InstallJobFailed)
        expect(error.message).toContain('could not connect')
        expect(error.message).not.toContain(PASSWORD)
        expect(error.message).not.toContain(DB_PASSWORD)
        expect(calls.at(-1)).toBe('remove:job-1')

        const text = JSON.stringify(events)
        expect(text).not.toContain(PASSWORD)
        expect(text).not.toContain(DB_PASSWORD)
        const failed = events
            .flatMap((e) => (e.type === 'snapshot' ? [e] : []))
            .at(-1)
            ?.steps.find((s) => s.id === 'run_migrations')
        expect(failed?.status).toBe('failed')
        expect(events.some((e) => e.type === 'completed')).toBe(false)
    })

    it('reports the exit code when the job printed no reason', async () => {
        const { service } = make({ exitCode: 3, stdout: [] })
        const error = await failureOf(service.run(INPUT))
        expect(error.message).toMatch(/exited with code 3/)
    })

    it('fails on exit 0 without a done line', async () => {
        const { service } = make({
            stdout: [
                json({ type: 'step', id: 'ensure_empty', status: 'completed' }),
            ],
        })
        await failureOf(service.run(INPUT))
    })

    it('removes the container when it cannot be started, without leaking the password', async () => {
        const { service, calls } = make({
            startError: `driver failed with ${PASSWORD}`,
        })
        const error = await failureOf(service.run(INPUT))
        expect(error.message).not.toContain(PASSWORD)
        expect(calls).toContain('remove:job-1')
    })

    it('does not try to remove a container that was never created', async () => {
        const { service, calls } = make({ createError: 'no such image' })
        const error = await failureOf(service.run(INPUT))
        expect(error.message).toContain('no such image')
        expect(calls).toEqual(['create'])
    })

    it('removes the container when the job never exits', async () => {
        const { service, calls } = make({ waitNever: true }, undefined, 25)
        const error = await failureOf(service.run(INPUT))
        expect(error).toBeInstanceOf(InstallJobFailed)
        expect(error.message).not.toContain(PASSWORD)
        expect(calls.at(-1)).toBe('remove:job-1')
    })

    it('re-reads the log when the live stream drops, so the verdict survives', async () => {
        const { service } = make({ streamError: true })
        const result = await service.run(INPUT)
        expect(result.nodeId.length).toBeGreaterThan(0)
    })

    it('fails loudly naming DEPLOYER_INSTALL_IMAGE, and touches no container', async () => {
        const { service, calls } = make({}, {})
        const error = await failureOf(service.run(INPUT))
        expect(error.message).toContain('DEPLOYER_INSTALL_IMAGE')
        expect(calls).toEqual([])
    })
})

describe('InstallJobService.enabled', () => {
    it('follows ORCHESTRATOR_RUNS_INSTALL', () => {
        expect(
            make({}, { ORCHESTRATOR_RUNS_INSTALL: 'true' }).service.enabled()
        ).toBe(true)
        expect(make({}, {}).service.enabled()).toBe(false)
    })
})

describe('buildInstallContainerOptions', () => {
    it('labels the container so a leftover can be found', () => {
        const options = buildInstallContainerOptions(
            { image: 'i', network: null, depOutputVolume: null, nodeEnv: null },
            INPUT,
            'deployer-install-x'
        )
        expect(options.name).toBe('deployer-install-x')
        expect(options.Labels).toEqual({ 'deployer.install-job': 'true' })
        expect(options.HostConfig?.AutoRemove).toBe(false)
    })
})
