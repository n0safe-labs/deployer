import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    EngineBrokerStore,
    EngineBrokerStoreError,
    type EngineBrokerAuditEntry,
    type EngineBrokerAuditInput,
    type EngineBrokerStoreShape,
} from '../../local/engine-broker-store/engine-broker-store'
import {
    DockerEngine,
    DockerEngineError,
    type DockerEngineShape,
} from '../../network/doors/docker-engine/docker-engine'

import {
    EngineBrokerCapabilityDeniedError,
    EngineBrokerEngineUnavailableError,
    EngineBrokerInvalidRequestError,
    EngineBrokerStoreUnavailableError,
    EngineBrokerUnsupportedVerbError,
} from './engine-broker.errors'
import { EngineBroker } from './engine-broker.service'

const DIGEST = `registry.example/app@sha256:${'a'.repeat(64)}`

type AuditCall = EngineBrokerAuditInput

function makeFakeStore(
    options: {
        readonly grants?: readonly string[]
        readonly isGrantedError?: boolean
        readonly recordAuditError?: boolean
    } = {}
) {
    const grants = new Set(options.grants ?? [])
    const audit: EngineBrokerAuditEntry[] = []
    const auditCalls: AuditCall[] = []
    const grantChecks: { callerId: string; capability: string }[] = []
    const store: EngineBrokerStoreShape = {
        grant: () => Effect.void,
        revoke: () => Effect.succeed(false),
        capabilitiesFor: () => Effect.succeed([]),
        isGranted: (callerId, capability) => {
            grantChecks.push({ callerId, capability })
            if (options.isGrantedError === true) {
                return Effect.fail(
                    new EngineBrokerStoreError({ operation: 'isGranted' })
                )
            }
            return Effect.succeed(grants.has(`${callerId}:${capability}`))
        },
        recordAudit: (input) => {
            auditCalls.push(input)
            if (options.recordAuditError === true) {
                return Effect.fail(
                    new EngineBrokerStoreError({ operation: 'recordAudit' })
                )
            }
            const entry: EngineBrokerAuditEntry = {
                id: audit.length + 1,
                ...input,
            }
            audit.push(entry)
            return Effect.succeed(entry)
        },
        listAudit: () => Effect.succeed(audit),
        ping: () => Effect.void,
        close: () => Effect.void,
    }
    return { store, grants, audit, auditCalls, grantChecks }
}

function makeFakeEngine(overrides: Partial<DockerEngineShape> = {}) {
    const calls: string[] = []
    const createInputs: { name: string; spec: Record<string, unknown> }[] =
        []
    const execInputs: {
        idOrName: string
        command: string
        timeoutMs: number
    }[] = []
    const engine: DockerEngineShape = {
        inspectContainer: (name) => {
            calls.push(`inspectContainer:${name}`)
            return Effect.succeed({
                id: 'container-1',
                running: true,
                labels: { 'deployer.service': 'web' },
                networks: ['deployer-overlay'],
                networkAddresses: { 'deployer-overlay': ['10.0.0.2'] },
                publishedPorts: [],
                health: 'none',
                healthcheckCommand: null,
                healthLog: null,
            })
        },
        listContainers: () => {
            calls.push('listContainers')
            return Effect.succeed([])
        },
        containerLogs: () => {
            calls.push('containerLogs')
            return Effect.succeed(
                (async function* () {
                    await Promise.resolve()
                    yield { stream: 'stdout' as const, line: 'hello' }
                })()
            )
        },
        execInContainer: (idOrName, command, timeoutMs) => {
            calls.push(`exec:${idOrName}:${command}:${String(timeoutMs)}`)
            execInputs.push({ idOrName, command, timeoutMs })
            return Effect.succeed({
                exitCode: 0,
                output: 'ok',
                timedOut: false,
            })
        },
        swarmNodeId: () => {
            calls.push('swarmNodeId')
            return Effect.succeed(null)
        },
        listNetworks: () => {
            calls.push('listNetworks')
            return Effect.succeed([])
        },
        listServices: () => {
            calls.push('listServices')
            return Effect.succeed([])
        },
        listTasks: () => {
            calls.push('listTasks')
            return Effect.succeed([])
        },
        createContainer: (name, spec) => {
            calls.push(`createContainer:${name}`)
            createInputs.push({ name, spec })
            return Effect.succeed('container-1')
        },
        startContainer: (id) => {
            calls.push(`startContainer:${id}`)
            return Effect.void
        },
        removeContainer: (id) => {
            calls.push(`removeContainer:${id}`)
            return Effect.void
        },
        imageExists: () => {
            calls.push('imageExists')
            return Effect.succeed(true)
        },
        pullImage: () => {
            calls.push('pullImage')
            return Effect.void
        },
        networkExists: () => {
            calls.push('networkExists')
            return Effect.succeed(true)
        },
        findPortHolder: () => Effect.succeed(null),
        ...overrides,
    }
    return { engine, calls, createInputs, execInputs }
}

type Tags = DockerEngine | EngineBrokerStore

const provide = <A, E>(
    effect: Effect.Effect<A, E, Tags>,
    store: EngineBrokerStoreShape,
    engine: DockerEngineShape
): Effect.Effect<A, E> =>
    effect.pipe(
        Effect.provideService(EngineBrokerStore, store),
        Effect.provideService(DockerEngine, engine)
    )

const run = <A, E>(
    effect: Effect.Effect<A, E, Tags>,
    store: EngineBrokerStoreShape,
    engine: DockerEngineShape
): Promise<A> => Effect.runPromise(provide(effect, store, engine))

const flip = <A, E>(
    effect: Effect.Effect<A, E, Tags>,
    store: EngineBrokerStoreShape,
    engine: DockerEngineShape
): Promise<E> => Effect.runPromise(Effect.flip(provide(effect, store, engine)))

const service = () => new EngineBroker.live({ now: () => 1_000 })

describe('EngineBroker service', () => {
    it('enforces the caller grant, calls the narrow engine verb and records an allowed audit', async () => {
        const fakeStore = makeFakeStore({ grants: ['runtime:containers.read'] })
        const fakeEngine = makeFakeEngine()
        const broker = service()

        const response = await run(
            broker.execute('runtime', {
                capability: 'containers.read',
                verb: 'inspectContainer',
                name: 'web-1',
            }),
            fakeStore.store,
            fakeEngine.engine
        )

        expect(response).toMatchObject({
            ok: true,
            capability: 'containers.read',
            verb: 'inspectContainer',
            result: {
                container: {
                    id: 'container-1',
                    running: true,
                },
            },
        })
        expect(fakeEngine.calls).toEqual(['inspectContainer:web-1'])
        expect(fakeStore.grantChecks).toEqual([
            { callerId: 'runtime', capability: 'containers.read' },
        ])
        expect(fakeStore.audit).toHaveLength(1)
        expect(fakeStore.audit[0]).toMatchObject({
            callerId: 'runtime',
            capability: 'containers.read',
            verb: 'inspectContainer',
            allowed: true,
            reason: 'executed',
            createdAt: 1_000,
        })
        expect(fakeStore.audit[0]?.requestHash).toMatch(/^[0-9a-f]{64}$/)
    })

    it('denies a caller without the capability grant and records the denial', async () => {
        const fakeStore = makeFakeStore()
        const fakeEngine = makeFakeEngine()
        const broker = service()

        const error = await flip(
            broker.execute('fleet', {
                capability: 'containers.read',
                verb: 'inspectContainer',
                name: 'web-1',
            }),
            fakeStore.store,
            fakeEngine.engine
        )

        expect(error).toBeInstanceOf(EngineBrokerCapabilityDeniedError)
        expect(error).toMatchObject({
            callerId: 'fleet',
            capability: 'containers.read',
            verb: 'inspectContainer',
            dependency: 'engine-broker-grant',
        })
        expect(fakeEngine.calls).toEqual([])
        expect(fakeStore.audit[0]).toMatchObject({
            callerId: 'fleet',
            allowed: false,
            reason: 'capability_denied',
        })
    })

    it('builds a hardened spec for createContainer and returns the container id', async () => {
        const fakeStore = makeFakeStore({
            grants: ['runtime:containers.lifecycle'],
        })
        const fakeEngine = makeFakeEngine()
        const broker = service()

        const response = await run(
            broker.execute('runtime', {
                capability: 'containers.lifecycle',
                verb: 'createContainer',
                name: 'deployer-web',
                image: DIGEST,
                command: ['/app/server'],
                env: { NODE_ENV: 'production' },
                labels: { 'deployer.service': 'web' },
                user: { uid: 1000, gid: 1000 },
                networkMode: 'deployer-overlay',
                pidsLimit: 128,
                memoryBytes: 268_435_456,
                nanoCpus: 500_000_000,
            }),
            fakeStore.store,
            fakeEngine.engine
        )

        expect(response).toMatchObject({
            ok: true,
            capability: 'containers.lifecycle',
            verb: 'createContainer',
            result: { containerId: 'container-1' },
        })
        expect(fakeEngine.createInputs).toHaveLength(1)
        const created = fakeEngine.createInputs[0]
        expect(created?.name).toBe('deployer-web')
        expect(created?.spec.Image).toBe(DIGEST)
        expect(created?.spec.User).toBe('1000:1000')
        expect(created?.spec.HostConfig).toMatchObject({
            CapDrop: ['ALL'],
            CapAdd: [],
            Privileged: false,
            ReadonlyRootfs: true,
            PublishAllPorts: false,
            PortBindings: {},
            NetworkMode: 'deployer-overlay',
        })
        expect(created?.spec.HostConfig).not.toHaveProperty('Binds')
        expect(created?.spec.HostConfig).not.toHaveProperty('Mounts')
    })

    it('runs only an allowlisted exec command and caps its output', async () => {
        const fakeStore = makeFakeStore({ grants: ['runtime:containers.exec'] })
        const execInputs: {
            idOrName: string
            command: string
            timeoutMs: number
        }[] = []
        const fakeEngine = makeFakeEngine({
            execInContainer: (idOrName, command, timeoutMs) => {
                execInputs.push({ idOrName, command, timeoutMs })
                return Effect.succeed({
                    exitCode: 0,
                    output: 'abcdefghijklmnopqrstuvwxyz',
                    timedOut: false,
                })
            },
        })
        const broker = service()

        const response = await run(
            broker.execute('runtime', {
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['uname', '-a'],
                timeoutMs: 1_500,
                maxOutputBytes: 8,
            }),
            fakeStore.store,
            fakeEngine.engine
        )
        expect(execInputs).toEqual([
            { idOrName: 'web-1', command: 'uname -a', timeoutMs: 1_500 },
        ])
        expect(response).toMatchObject({
            ok: true,
            result: {
                exitCode: 0,
                output: 'abcdefgh',
                timedOut: false,
                truncated: true,
            },
        })

        const rejectedEngine = makeFakeEngine()
        const error = await flip(
            broker.execute('runtime', {
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['sh', '-c', 'rm -rf /'],
            }),
            fakeStore.store,
            rejectedEngine.engine
        )
        expect(error).toBeInstanceOf(EngineBrokerInvalidRequestError)
        expect(rejectedEngine.calls).toEqual([])
        expect(fakeStore.audit.at(-1)).toMatchObject({
            allowed: false,
            reason: 'invalid_request',
        })
    })

    it('bounds container log output and reports truncation', async () => {
        const fakeStore = makeFakeStore({ grants: ['runtime:containers.logs'] })
        const fakeEngine = makeFakeEngine({
            containerLogs: () =>
                Effect.succeed(
                    (async function* () {
                        await Promise.resolve()
                        yield {
                            stream: 'stdout' as const,
                            line: 'the first line is long',
                        }
                        yield {
                            stream: 'stdout' as const,
                            line: 'the second line is long',
                        }
                    })()
                ),
        })
        const response = await run(
            service().execute('runtime', {
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                maxBytes: 12,
            }),
            fakeStore.store,
            fakeEngine.engine
        )
        expect(response).toMatchObject({
            ok: true,
            result: { truncated: true },
        })
        if (response.verb === 'logs') {
            const result = response.result as {
                readonly bytes: number
                readonly output: string
            }
            expect(result.bytes).toBeLessThanOrEqual(12)
            expect(
                Buffer.byteLength(result.output, 'utf8')
            ).toBeLessThanOrEqual(12)
        }
    })

    it('returns typed failures for store unavailability, unknown verbs and invalid requests', async () => {
        const fakeEngine = makeFakeEngine()
        const failingGrant = makeFakeStore({ isGrantedError: true })
        const storeError = await flip(
            service().execute('runtime', {
                capability: 'containers.read',
                verb: 'listContainers',
            }),
            failingGrant.store,
            fakeEngine.engine
        )
        expect(storeError).toBeInstanceOf(EngineBrokerStoreUnavailableError)
        expect(storeError).toMatchObject({
            operation: 'isGranted',
            dependency: 'engine-broker-store',
        })
        expect(fakeEngine.calls).toEqual([])

        const failingAudit = makeFakeStore({
            grants: ['runtime:containers.read'],
            recordAuditError: true,
        })
        const auditError = await flip(
            service().execute('runtime', {
                capability: 'containers.read',
                verb: 'listContainers',
            }),
            failingAudit.store,
            fakeEngine.engine
        )
        expect(auditError).toBeInstanceOf(EngineBrokerStoreUnavailableError)

        const store = makeFakeStore()
        const unknown = await flip(
            service().execute('runtime', {
                capability: 'containers.read',
                verb: 'runRawDocker',
            }),
            store.store,
            fakeEngine.engine
        )
        expect(unknown).toBeInstanceOf(EngineBrokerUnsupportedVerbError)
        expect(unknown).toMatchObject({ reason: 'unknown_verb' })
        expect(store.audit[0]).toMatchObject({
            allowed: false,
            reason: 'unknown_verb',
        })

        const invalid = await flip(
            service().execute('runtime', {
                capability: 'containers.read',
                verb: 'inspectContainer',
                name: 'web-1',
                organizationId: 'org-other',
            }),
            store.store,
            fakeEngine.engine
        )
        expect(invalid).toBeInstanceOf(EngineBrokerInvalidRequestError)
        expect(store.audit.at(-1)).toMatchObject({
            allowed: false,
            reason: 'invalid_request',
        })
    })

    it('maps Docker engine failures to a typed sanitized error and audits the failure', async () => {
        const fakeStore = makeFakeStore({ grants: ['runtime:containers.read'] })
        const fakeEngine = makeFakeEngine({
            inspectContainer: () =>
                Effect.fail(
                    new DockerEngineError({
                        status: 500,
                        message: 'engine exploded token=supersecret',
                    })
                ),
        })
        const error = await flip(
            service().execute('runtime', {
                capability: 'containers.read',
                verb: 'inspectContainer',
                name: 'web-1',
            }),
            fakeStore.store,
            fakeEngine.engine
        )
        expect(error).toBeInstanceOf(EngineBrokerEngineUnavailableError)
        expect(error.publicMessage()).toContain('[REDACTED]')
        expect(error.publicMessage()).not.toContain('supersecret')
        expect(error).toMatchObject({ dependency: 'docker-engine' })
        expect(fakeStore.audit[0]).toMatchObject({
            allowed: true,
            reason: 'engine_unavailable',
        })
    })
})
