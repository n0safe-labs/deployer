import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Duration, Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type {
    RuntimeAdminJobExecInput,
    RuntimeAdminJobPayload,
} from '@deployer/node-agent-contracts/node/runtime-job'

import {
    openRuntimeAdminJobStore,
    RuntimeAdminJobStore,
    type RuntimeAdminJobStoreShape,
} from '../../../local/runtime-admin-job-store/runtime-admin-job-store'
import {
    DockerEngine,
    DockerEngineError,
    type DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'
import { NodeIdentity } from '../../mesh/services/node-identity.service'

import {
    buildRuntimeAdminJobSpec,
    runtimeAdminJobRequestHash,
    verifyRuntimeAdminJobSpecHardening,
} from './runtime-admin-job.rules'
import { RuntimeAdminJobService } from './runtime-admin-job.service'

const DIGEST = 'a'.repeat(64)

const PAYLOAD: RuntimeAdminJobPayload = {
    kind: 'task',
    image: `registry.example/app@sha256:${DIGEST}`,
    command: ['echo', 'ok'],
    env: { API_TOKEN: 'supersecret', FOO: 'bar' },
    timeoutMs: 2_000,
    maxOutputBytes: 65_536,
    networkMode: 'deployer-svc-api',
    ownershipLabels: {
        'deployer.managed': 'true',
        'deployer.workload_id': 'wl-1',
    },
    hardening: {
        runAsUid: 1000,
        runAsGid: 1000,
        pidsLimit: 128,
        memoryBytes: 268_435_456,
        nanoCpus: 500_000_000,
    },
}

const execInput = (
    overrides: Partial<RuntimeAdminJobExecInput> = {}
): RuntimeAdminJobExecInput => ({
    jobId: 'job-1',
    nodeId: 'node-a',
    leaseOwner: 'worker-1',
    attempt: 1,
    leaseMs: 5_000,
    idempotencyKey: 'key-1',
    payload: PAYLOAD,
    ...overrides,
})

const dirs: string[] = []
const stores: RuntimeAdminJobStoreShape[] = []

const freshStore = async (): Promise<RuntimeAdminJobStoreShape> => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-admin-job-service-'))
    dirs.push(dir)
    const store = await openRuntimeAdminJobStore(dir)
    stores.push(store)
    return store
}

afterEach(async () => {
    for (const store of stores.splice(0)) {
        await Effect.runPromise(store.close()).catch(() => undefined)
    }
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

function makeFakeEngine(
    options: {
        readonly imagePresent?: boolean
        readonly createError?: DockerEngineError
        readonly wait?: () => Effect.Effect<number | null, DockerEngineError>
        readonly containerLogs?: DockerEngineShape['containerLogs']
    } = {}
) {
    const calls: string[] = []
    const createInputs: { name: string; spec: Record<string, unknown> }[] =
        []
    const engine: DockerEngineShape = {
        inspectContainer: () => Effect.succeed(null),
        listContainers: () => Effect.succeed([]),
        containerLogs:
            options.containerLogs ??
            (() =>
                Effect.succeed(
                    (async function* () {
                        await Promise.resolve()
                        yield {
                            stream: 'stdout' as const,
                            line: 'token=supersecret task output',
                        }
                    })()
                )),
        execInContainer: () =>
            Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
        swarmNodeId: () => Effect.succeed(null),
        listNetworks: () => Effect.succeed([]),
        listServices: () => Effect.succeed([]),
        listTasks: () => Effect.succeed([]),
        createContainer: (name, spec) => {
            calls.push('createContainer')
            createInputs.push({ name, spec })
            if (options.createError !== undefined) {
                return Effect.fail(options.createError)
            }
            return Effect.succeed('ctr-1')
        },
        startContainer: () => {
            calls.push('startContainer')
            return Effect.void
        },
        waitContainer: () => {
            calls.push('waitContainer')
            if (options.wait !== undefined) return options.wait()
            return Effect.succeed(0)
        },
        removeContainer: () => {
            calls.push('removeContainer')
            return Effect.void
        },
        imageExists: () => {
            calls.push('imageExists')
            return Effect.succeed(options.imagePresent !== false)
        },
        pullImage: () => Effect.void,
        networkExists: () => Effect.succeed(false),
        findPortHolder: () => Effect.succeed(null),
    }
    return { engine, calls, createInputs }
}

function runService<A, E>(
    effect: Effect.Effect<
        A,
        E,
        RuntimeAdminJobStore | DockerEngine | NodeIdentity
    >,
    store: RuntimeAdminJobStoreShape,
    engine: DockerEngineShape,
    nodeId = 'node-a'
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeAdminJobStore, store),
            Effect.provideService(DockerEngine, engine),
            Effect.provideService(NodeIdentity, { nodeId })
        )
    )
}

describe('RuntimeAdminJobService execution', () => {
    it('runs a hardened container, waits, removes it, and returns a summary without output', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine()
        const now = 1_000_000
        const service = new RuntimeAdminJobService.live({ now: () => now })
        const response = await runService(
            service.exec(execInput()),
            store,
            fake.engine
        )
        expect(response).toMatchObject({
            ok: true,
            nodeId: 'node-a',
            jobId: 'job-1',
            replayed: false,
            result: {
                exitCode: 0,
                outputTruncated: false,
                timedOut: false,
                durationMs: 0,
            },
        })
        if (!response.ok) throw new Error('expected success')
        expect(response.result.taskId.length).toBeGreaterThan(0)
        expect(fake.calls).toEqual([
            'imageExists',
            'createContainer',
            'startContainer',
            'waitContainer',
            'removeContainer',
        ])
        const created = fake.createInputs[0]!
        expect(created.name).toBe(`deployer-app-job-${response.result.taskId}`)
        expect(created.spec).toMatchObject({
            name: `deployer-app-job-${response.result.taskId}`,
            Image: PAYLOAD.image,
            Cmd: PAYLOAD.command,
            Env: ['API_TOKEN=supersecret', 'FOO=bar'],
            User: '1000:1000',
            WorkingDir: '/app',
            Labels: {
                'deployer.managed': 'true',
                'deployer.workload_id': 'wl-1',
                'deployer.managed_reason': 'runtime_app_child',
                'deployer.child': 'true',
            },
            HostConfig: {
                NetworkMode: 'deployer-svc-api',
                CapDrop: ['ALL'],
                CapAdd: [],
                SecurityOpt: ['no-new-privileges=true'],
                ReadonlyRootfs: true,
                PidsLimit: 128,
                Memory: 268_435_456,
                MemorySwap: 268_435_456,
                NanoCpus: 500_000_000,
                Privileged: false,
                PublishAllPorts: false,
                PortBindings: {},
                LogConfig: {
                    Type: 'json-file',
                    Config: { 'max-size': '10m', 'max-file': '3' },
                },
            },
        })
        const hostConfig = created.spec.HostConfig as {
            readonly Tmpfs: Record<string, string>
            readonly SecurityOpt: string[]
        }
        expect(hostConfig.Tmpfs['/tmp']).toContain('noexec')
        expect(hostConfig.Tmpfs['/tmp']).toContain('size=64m')
        expect(hostConfig.SecurityOpt.join(' ')).not.toContain('unconfined')
        expect('seccompProfile' in created.spec).toBe(false)
        expect('output' in response.result).toBe(false)
        const row = await Effect.runPromise(store.getJob('job-1'))
        expect(row).toMatchObject({
            status: 'completed',
            leaseOwner: 'worker-1',
            attempt: 1,
        })
        expect(row?.result).toEqual(response.result)
    })

    it('force-removes on timeout and returns a timedOut result', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine({
            wait: () => Effect.sleep(Duration.millis(5_000)).pipe(Effect.as(0)),
        })
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })
        const response = await runService(
            service.exec(
                execInput({
                    payload: { ...PAYLOAD, timeoutMs: 100 },
                })
            ),
            store,
            fake.engine
        )
        expect(response).toMatchObject({
            ok: true,
            result: { exitCode: 124, timedOut: true },
        })
        expect(fake.calls).toContain('removeContainer')
        const row = await Effect.runPromise(store.getJob('job-1'))
        expect(row).toMatchObject({ status: 'failed', error: 'timeout' })
    })

    it('bounds collected log bytes without returning raw output', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine({
            containerLogs: () =>
                Effect.succeed(
                    (async function* () {
                        await Promise.resolve()
                        yield {
                            stream: 'stdout' as const,
                            line: `password=supersecret ${'x'.repeat(100)}`,
                        }
                        yield { stream: 'stderr' as const, line: 'tail' }
                    })()
                ),
        })
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })
        const response = await runService(
            service.exec(
                execInput({
                    payload: { ...PAYLOAD, maxOutputBytes: 10 },
                })
            ),
            store,
            fake.engine
        )
        expect(response).toMatchObject({
            ok: true,
            result: { outputTruncated: true },
        })
        expect(JSON.stringify(response)).not.toContain('supersecret')
        if (!response.ok) throw new Error('expected success')
        expect('output' in response.result).toBe(false)
    })

    it('refuses engine errors and missing images with typed failures and fails the row', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine({
            createError: new DockerEngineError({
                status: 500,
                message: 'engine exploded',
            }),
        })
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })
        const failed = await runService(
            service.exec(execInput()),
            store,
            fake.engine
        )
        expect(failed).toMatchObject({
            ok: false,
            code: 'node_admin_job_engine_unavailable',
            dependency: 'docker-engine',
            retryable: true,
        })
        expect(await Effect.runPromise(store.getJob('job-1'))).toMatchObject({
            status: 'failed',
        })

        const missing = makeFakeEngine({ imagePresent: false })
        const missingResponse = await runService(
            service.exec(
                execInput({ jobId: 'job-2', idempotencyKey: 'key-2' })
            ),
            store,
            missing.engine
        )
        expect(missingResponse).toMatchObject({
            ok: false,
            code: 'image_unavailable',
            dependency: 'deployment-image',
            retryable: false,
        })
        expect(missing.calls).toEqual(['imageExists'])
    })

    it('refuses invalid or weakened payloads without calling the engine', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine()
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })

        const unpinned = await runService(
            service.exec(
                execInput({
                    payload: {
                        ...PAYLOAD,
                        image: 'registry.example/app:latest',
                    },
                })
            ),
            store,
            fake.engine
        )
        expect(unpinned).toMatchObject({
            ok: false,
            code: 'invalid_job_payload',
            dependency: 'job-executor',
            retryable: false,
        })

        const root = await runService(
            service.exec(
                execInput({
                    payload: {
                        ...PAYLOAD,
                        hardening: { ...PAYLOAD.hardening, runAsUid: 0 },
                    },
                })
            ),
            store,
            fake.engine
        )
        expect(root).toMatchObject({
            ok: false,
            code: 'invalid_job_payload',
            dependency: 'job-executor',
        })

        const privileged = await runService(
            service.exec(
                execInput({
                    payload: {
                        ...PAYLOAD,
                        hardening: {
                            ...PAYLOAD.hardening,
                            privileged: true,
                        },
                    } as unknown as RuntimeAdminJobPayload,
                })
            ),
            store,
            fake.engine
        )
        expect(privileged).toMatchObject({
            ok: false,
            code: 'invalid_job_payload',
        })
        expect(fake.calls).toEqual([])
    })

    it('checks the built spec hardening and rejects a weakened spec', () => {
        const built = buildRuntimeAdminJobSpec(PAYLOAD, 'task-1')
        expect(built.ok).toBe(true)
        if (!built.ok) throw new Error('expected build to succeed')
        expect(verifyRuntimeAdminJobSpecHardening(built.spec)).toEqual({
            ok: true,
        })
        expect(
            verifyRuntimeAdminJobSpecHardening({
                ...built.spec,
                HostConfig: {
                    ...built.spec.HostConfig,
                    Privileged: true as unknown as false,
                },
            })
        ).toMatchObject({ ok: false, field: 'Privileged' })
        expect(
            verifyRuntimeAdminJobSpecHardening({
                ...built.spec,
                HostConfig: {
                    ...built.spec.HostConfig,
                    SecurityOpt: ['seccomp=unconfined'],
                },
            })
        ).toMatchObject({ ok: false, field: 'SecurityOpt' })
    })
})

describe('RuntimeAdminJobService idempotency and leases', () => {
    it('replays a completed result and refuses conflicting key or request hash', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine()
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })
        const first = await runService(
            service.exec(execInput()),
            store,
            fake.engine
        )
        expect(first.ok).toBe(true)
        fake.calls.length = 0

        const replay = await runService(
            service.exec(
                execInput({
                    attempt: 4,
                    leaseOwner: 'worker-9',
                    leaseMs: 9_000,
                })
            ),
            store,
            fake.engine
        )
        expect(replay).toEqual(
            first.ok
                ? {
                      ok: true,
                      nodeId: 'node-a',
                      jobId: 'job-1',
                      replayed: true,
                      result: first.result,
                  }
                : null
        )
        expect(fake.calls).toEqual([])

        const conflictingKey = await runService(
            service.exec(
                execInput({ attempt: 2, idempotencyKey: 'different-key' })
            ),
            store,
            fake.engine
        )
        expect(conflictingKey).toMatchObject({
            ok: false,
            code: 'idempotency_conflict',
            dependency: 'job-executor',
            retryable: false,
        })

        const conflictingPayload = await runService(
            service.exec(
                execInput({
                    payload: { ...PAYLOAD, command: ['echo', 'different'] },
                })
            ),
            store,
            fake.engine
        )
        expect(conflictingPayload).toMatchObject({
            ok: false,
            code: 'idempotency_conflict',
        })
        expect(fake.calls).toEqual([])
    })

    it('refuses an unexpired held lease, extends heartbeat, and takes over after expiry', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine()
        let now = 1_000_000
        const service = new RuntimeAdminJobService.live({ now: () => now })
        const requestHash = runtimeAdminJobRequestHash({
            nodeId: 'node-a',
            payload: PAYLOAD,
        })
        await Effect.runPromise(
            store.beginExec({
                jobId: 'job-1',
                nodeId: 'node-a',
                idempotencyKey: 'key-1',
                requestHash,
                leaseOwner: 'worker-1',
                attempt: 1,
                leaseMs: 5_000,
                now,
            })
        )

        const held = await runService(
            service.exec(
                execInput({
                    leaseOwner: 'worker-2',
                    attempt: 2,
                    idempotencyKey: 'key-2',
                })
            ),
            store,
            fake.engine
        )
        expect(held).toMatchObject({
            ok: false,
            code: 'lease_held',
            dependency: 'job-executor',
            retryable: true,
        })
        expect(fake.calls).toEqual([])

        now += 1_000
        const beat = await runService(
            service.heartbeat({
                jobId: 'job-1',
                leaseOwner: 'worker-1',
                attempt: 1,
                leaseMs: 5_000,
            }),
            store,
            fake.engine
        )
        expect(beat).toEqual({
            ok: true,
            nodeId: 'node-a',
            jobId: 'job-1',
            leaseExpiresAt: new Date(now + 5_000).toISOString(),
            heartbeatAt: new Date(now).toISOString(),
            reason: null,
        })
        const stale = await runService(
            service.heartbeat({
                jobId: 'job-1',
                leaseOwner: 'worker-2',
                attempt: 1,
                leaseMs: 5_000,
            }),
            store,
            fake.engine
        )
        expect(stale).toMatchObject({ ok: false, reason: 'lease_lost' })

        now += 6_000
        const takeover = await runService(
            service.exec(
                execInput({
                    leaseOwner: 'worker-2',
                    attempt: 2,
                    idempotencyKey: 'key-2',
                })
            ),
            store,
            fake.engine
        )
        expect(takeover).toMatchObject({
            ok: true,
            replayed: false,
            result: { exitCode: 0 },
        })
        expect(await Effect.runPromise(store.getJob('job-1'))).toMatchObject({
            status: 'completed',
            leaseOwner: 'worker-2',
            attempt: 2,
        })
        const staleAfter = await runService(
            service.heartbeat({
                jobId: 'job-1',
                leaseOwner: 'worker-1',
                attempt: 1,
                leaseMs: 5_000,
            }),
            store,
            fake.engine
        )
        expect(staleAfter).toMatchObject({ ok: false, reason: 'not_running' })
    })

    it('refuses cross-node requests without touching the engine', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine()
        const service = new RuntimeAdminJobService.live({
            now: () => 1_000_000,
        })
        const mismatch = await runService(
            service.exec(execInput({ nodeId: 'node-b' })),
            store,
            fake.engine
        )
        expect(mismatch).toMatchObject({
            ok: false,
            code: 'node_id_mismatch',
            dependency: 'node-admin-transport',
            retryable: false,
        })
        expect(fake.calls).toEqual([])
        expect(await Effect.runPromise(store.getJob('job-1'))).toBeNull()
    })

    it('aborts and removes the container when the local heartbeat loses the lease', async () => {
        const store = await freshStore()
        const fake = makeFakeEngine({
            wait: () =>
                Effect.sleep(Duration.millis(10_000)).pipe(Effect.as(0)),
        })
        let now = 1_000_000
        const service = new RuntimeAdminJobService.live({ now: () => now })
        const promise = runService(
            service.exec(execInput({ leaseMs: 100 })),
            store,
            fake.engine
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        now += 10_000
        const response = await promise
        expect(response).toMatchObject({
            ok: false,
            code: 'lease_lost',
            dependency: 'job-executor',
            retryable: true,
        })
        expect(fake.calls).toContain('removeContainer')
    })
})
