import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    DockerEngine,
    DockerNotFound,
    type DockerEngineShape,
} from '@deployer/docker'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'

import {
    RuntimeDb,
    RuntimeDatabasePort,
} from '../../../core/database/runtime-db'
import { RegistryCredentials } from '../../runners/registry-credentials.service'
import { provideTo } from '../../runners/testing'
import {
    EMBEDDED_REGISTRY_ALIAS,
    EMBEDDED_REGISTRY_HTPASSWD_PATH,
    EMBEDDED_REGISTRY_IMAGE_DEFAULT,
    EMBEDDED_REGISTRY_PUBLISHED_PORT,
    EMBEDDED_REGISTRY_SECRET_PREFIX,
    EMBEDDED_REGISTRY_STORAGE_PATH,
    EMBEDDED_REGISTRY_VOLUME_NAME,
    buildEmbeddedRegistrySpec,
    embeddedRegistryHtpasswdSecretName,
    evaluateRegistryDaemonTrust,
    ipv4InCidr,
} from '../embedded-registry.rules'
import { EmbeddedRegistryStore } from '../repositories/embedded-registry.store'

import { EmbeddedRegistry } from './embedded-registry.service'

const dialect = new PgDialect()

type Row = {
    id: string
    name: string
    host: string
    username: string
    password: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

function row(overrides: Partial<Row> = {}): Row {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Embedded registry',
        host: '127.0.0.1:5000',
        username: 'deployer',
        password: 's3cret-embedded',
        isActive: true,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        ...overrides,
    }
}

/**
 * A Drizzle-shaped handle over an in-memory array.
 *
 * The WHERE fragment is read through `PgDialect`, so the spec exercises the production query the
 * store writes instead of replacing the store with a mock. The handle is thenable because
 * `RegistryCredentials` awaits `select().from(table)` without a `limit`.
 */
function fakeDatabase(initial: Row[] = []) {
    const rows = [...initial]
    let where: unknown
    let values: Record<string, unknown> | undefined
    let patch: Record<string, unknown> | undefined

    const matches = (candidate: Row): boolean => {
        if (where === undefined) return true
        const query = dialect.sqlToQuery(where as never)
        return query.params.some(
            (param) => param === candidate.id || param === candidate.host
        )
    }

    const handle = {
        select: () => {
            where = undefined
            return handle
        },
        from: () => handle,
        where: (fragment: unknown) => {
            where = fragment
            return handle
        },
        limit: (count: number) =>
            Promise.resolve(rows.filter(matches).slice(0, count)),
        insert: () => {
            values = undefined
            return handle
        },
        values: (next: Record<string, unknown>) => {
            values = next
            return handle
        },
        update: () => {
            where = undefined
            patch = undefined
            return handle
        },
        set: (next: Record<string, unknown>) => {
            patch = next
            return handle
        },
        returning: () => {
            if (values !== undefined) {
                const created = {
                    createdAt: new Date('2026-12-01T00:00:00.000Z'),
                    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
                    ...values,
                } as Row
                rows.push(created)
                values = undefined
                where = undefined
                return Promise.resolve([created])
            }
            if (patch !== undefined) {
                const selected = rows.filter(matches)
                const updated = selected.map((candidate) => ({
                    ...candidate,
                    ...patch,
                }))
                for (const next of updated) {
                    const index = rows.findIndex(
                        (candidate) => candidate.id === next.id
                    )
                    if (index >= 0) rows[index] = next
                }
                patch = undefined
                where = undefined
                return Promise.resolve(updated)
            }
            return Promise.resolve([])
        },
        then: (
            onFulfilled?: (value: Row[]) => unknown,
            onRejected?: (reason: unknown) => unknown
        ) =>
            Promise.resolve(rows.filter(matches)).then(onFulfilled, onRejected),
    }

    return { rows, db: handle }
}

function runtimeDbFor(db: unknown) {
    return {
        use: (fn: (database: unknown) => Promise<unknown>) =>
            Effect.promise(() => fn(db)),
        transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
            effect,
    } as never
}

type EngineInput = {
    readonly swarm?: 'active' | 'inactive' | 'worker'
    readonly service?: {
        readonly id?: string
        readonly replicas?: number
    } | null
    readonly tasks?: readonly {
        readonly state: string
        readonly containerId?: string
        readonly err?: string
    }[]
    readonly registryConfig?: unknown
    readonly secrets?: readonly string[]
    readonly storageOutput?: string
}

function fakeEngine(input: EngineInput = {}) {
    const calls = {
        reconcile: [] as SwarmServiceSpecInput[],
        scale: [] as { name: string; replicas: number }[],
        overlays: [] as string[],
        volumes: [] as string[],
        createdSecrets: [] as { name: string; data: string }[],
        removedSecrets: [] as string[],
        exec: [] as string[][],
    }
    const secretNames = new Set(input.secrets ?? [])
    const swarm = input.swarm ?? 'active'
    const service =
        input.service === undefined
            ? { id: 'svc-1', replicas: 1 }
            : input.service

    const engine = {
        swarmCluster: {
            info: () => {
                if (swarm === 'inactive') {
                    return Effect.succeed({
                        LocalNodeState: 'inactive',
                        ControlAvailable: false,
                    })
                }
                return Effect.succeed({
                    LocalNodeState: 'active',
                    ControlAvailable: swarm === 'active',
                })
            },
        },
        swarmServices: {
            inspect: (name: string) =>
                service === null
                    ? Effect.fail(
                          new DockerNotFound({
                              resource: `swarm service '${name}'`,
                          })
                      )
                    : Effect.succeed({
                          ID: service.id ?? 'svc-1',
                          Spec: {
                              Name: name,
                              Mode: {
                                  Replicated: {
                                      Replicas: service.replicas ?? 1,
                                  },
                              },
                          },
                      }),
            listTasks: () =>
                Effect.succeed(
                    (input.tasks ?? []).map((task, index) => ({
                        ID: `task-${String(index)}`,
                        Status: {
                            State: task.state,
                            ...(task.err === undefined
                                ? {}
                                : { Err: task.err }),
                            ...(task.containerId === undefined
                                ? {}
                                : {
                                      ContainerStatus: {
                                          ContainerID: task.containerId,
                                      },
                                  }),
                        },
                    }))
                ),
            reconcile: (spec: SwarmServiceSpecInput) =>
                Effect.sync(() => {
                    calls.reconcile.push(spec)
                }),
            scale: (name: string, replicas: number) =>
                Effect.sync(() => {
                    calls.scale.push({ name, replicas })
                }),
        },
        networks: {
            ensureOverlay: (options: { name: string }) =>
                Effect.sync(() => {
                    calls.overlays.push(options.name)
                }),
        },
        volumes: {
            ensure: (name: string) =>
                Effect.sync(() => {
                    calls.volumes.push(name)
                }),
        },
        swarmSecrets: {
            inspect: (name: string) =>
                secretNames.has(name)
                    ? Effect.succeed({ ID: 'secret-1', Name: name })
                    : Effect.fail(
                          new DockerNotFound({ resource: `secret '${name}'` })
                      ),
            create: (options: { name: string; data: string }) =>
                Effect.sync(() => {
                    secretNames.add(options.name)
                    calls.createdSecrets.push(options)
                    return { ID: 'secret-1', Name: options.name }
                }),
            list: () =>
                Effect.succeed(
                    [...secretNames].map((name) => ({
                        Spec: { Name: name, Labels: {} },
                    }))
                ),
            remove: (name: string) =>
                Effect.sync(() => {
                    secretNames.delete(name)
                    calls.removedSecrets.push(name)
                }),
        },
        info: () =>
            Effect.succeed(
                input.registryConfig === undefined
                    ? {
                          RegistryConfig: {
                              InsecureRegistryCIDRs: ['127.0.0.0/8'],
                          },
                      }
                    : input.registryConfig === null
                      ? {}
                      : { RegistryConfig: input.registryConfig }
            ),
        exec: {
            capture: (_id: string, command: string[]) =>
                Effect.sync(() => {
                    calls.exec.push(command)
                    return {
                        exitCode: 0,
                        output:
                            input.storageOutput ?? '48\t/var/lib/registry\n',
                    }
                }),
        },
    }

    return { engine: engine as unknown as DockerEngineShape, calls }
}

function makeFixture(
    input: {
        readonly rows?: Row[]
        readonly engine?: EngineInput
        readonly fetchImpl?: typeof fetch
    } = {}
) {
    const database = fakeDatabase(input.rows ?? [])
    const fake = fakeEngine(input.engine)
    const registry = provideTo(
        new EmbeddedRegistry.live(
            input.fetchImpl ?? (vi.fn() as unknown as typeof fetch)
        ),
        (effect) =>
            effect.pipe(
                Effect.provideService(DockerEngine, fake.engine),
                Effect.provideService(
                    EmbeddedRegistryStore,
                    new EmbeddedRegistryStore.live()
                ),
                Effect.provideService(RuntimeDb, runtimeDbFor(database.db)),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.provideService(ApiEnvironment, {
                    get: () => undefined,
                } as never)
            )
    )
    return { registry, database, calls: fake.calls }
}

describe('embedded registry spec builder', () => {
    const spec = buildEmbeddedRegistrySpec({
        serviceName: 'deployer-registry',
        image: EMBEDDED_REGISTRY_IMAGE_DEFAULT,
        volumeName: EMBEDDED_REGISTRY_VOLUME_NAME,
        network: 'deployer-platform-overlay',
        htpasswdSecretName: 'deployer_registry_htpasswd_test',
    })

    it('runs registry:2 on a dedicated volume with a healthcheck and restart policy', () => {
        expect(spec.image).toBe('registry:2')
        expect(spec.mounts).toEqual([
            {
                type: 'volume',
                source: EMBEDDED_REGISTRY_VOLUME_NAME,
                target: EMBEDDED_REGISTRY_STORAGE_PATH,
                readOnly: false,
            },
        ])
        expect(spec.healthcheck?.test).toBeDefined()
        expect(spec.restartPolicy).toEqual({
            condition: 'any',
            delayMs: 5_000,
            maxAttempts: 0,
        })
        expect(spec.updateConfig.order).toBe('stop-first')
    })

    it('enables htpasswd auth from a secret mount without putting the password in the spec', () => {
        const serialized = JSON.stringify(spec)
        expect(spec.env).toContain('REGISTRY_AUTH=htpasswd')
        expect(spec.env).toContain(
            `REGISTRY_AUTH_HTPASSWD_PATH=${EMBEDDED_REGISTRY_HTPASSWD_PATH}`
        )
        expect(spec.secrets).toEqual([
            {
                source: 'deployer_registry_htpasswd_test',
                target: 'htpasswd',
                mode: 0o400,
            },
        ])
        expect(serialized).not.toContain('s3cret')
        expect(serialized).not.toContain('password')
    })

    it('publishes the ingress port on every node and joins the platform overlay', () => {
        expect(spec.endpointPorts).toEqual([
            {
                targetPort: 5000,
                publishedPort: EMBEDDED_REGISTRY_PUBLISHED_PORT,
                protocol: 'tcp',
                publishMode: 'ingress',
            },
        ])
        expect(spec.networks[0]).toEqual({
            target: 'deployer-platform-overlay',
            aliases: [EMBEDDED_REGISTRY_ALIAS],
        })
        expect(spec.endpointMode).toBe('dnsrr')
    })

    it('derives a stable, non-secret secret name per credential generation', () => {
        const first = embeddedRegistryHtpasswdSecretName('deployer', 'one')
        const again = embeddedRegistryHtpasswdSecretName('deployer', 'one')
        const rotated = embeddedRegistryHtpasswdSecretName('deployer', 'two')
        expect(first).toBe(again)
        expect(first).not.toBe(rotated)
        expect(first.startsWith(EMBEDDED_REGISTRY_SECRET_PREFIX)).toBe(true)
        expect(first).not.toContain('one')
    })
})

describe('daemon trust', () => {
    it('trusts the loopback pull host through the daemon default range', () => {
        const trust = evaluateRegistryDaemonTrust(
            { RegistryConfig: { InsecureRegistryCIDRs: ['127.0.0.0/8'] } },
            '127.0.0.1:5000'
        )
        expect(trust).toEqual({
            trusted: true,
            host: '127.0.0.1:5000',
            reason: null,
        })
    })

    it('trusts an explicit insecure IndexConfig, and refuses an explicit secure one', () => {
        expect(
            evaluateRegistryDaemonTrust(
                {
                    RegistryConfig: {
                        IndexConfigs: {
                            '127.0.0.1:5000': { Secure: false },
                        },
                    },
                },
                '127.0.0.1:5000'
            ).trusted
        ).toBe(true)

        const secure = evaluateRegistryDaemonTrust(
            {
                RegistryConfig: {
                    IndexConfigs: {
                        '127.0.0.1:5000': { Secure: true },
                    },
                },
            },
            '127.0.0.1:5000'
        )
        expect(secure.trusted).toBe(false)
        expect(secure.reason).toContain('plain HTTP')
    })

    it('reports the remediation instead of editing the daemon when the range is missing', () => {
        const trust = evaluateRegistryDaemonTrust(
            { RegistryConfig: { InsecureRegistryCIDRs: [] } },
            '127.0.0.1:5000'
        )
        expect(trust.trusted).toBe(false)
        expect(trust.reason).toContain('insecure-registries')
        expect(trust.reason).toContain('does not modify')
    })

    it('is unknown, never trusted, when the daemon did not report its registry config', () => {
        const trust = evaluateRegistryDaemonTrust({}, '127.0.0.1:5000')
        expect(trust.trusted).toBeNull()
        expect(trust.reason).toContain('insecure-registries')
    })

    it('matches IPv4 CIDRs without treating a different range as trusted', () => {
        expect(ipv4InCidr('127.0.0.1', '127.0.0.0/8')).toBe(true)
        expect(ipv4InCidr('127.255.255.255', '127.0.0.0/8')).toBe(true)
        expect(ipv4InCidr('10.1.2.3', '10.0.0.0/8')).toBe(true)
        expect(ipv4InCidr('11.1.2.3', '10.0.0.0/8')).toBe(false)
        expect(ipv4InCidr('127.0.0.1', '::1/128')).toBe(false)
        expect(ipv4InCidr('127.0.0.1', '127.0.0.0/33')).toBe(false)
        expect(ipv4InCidr('127.0.0.1', '127.0.0.1')).toBe(true)
    })
})

describe('embedded registry status', () => {
    it('reports unsupported on an engine that is not a swarm member, without deploying', async () => {
        const { registry, calls } = makeFixture({
            rows: [row()],
            engine: { swarm: 'inactive' },
        })

        const status = await Effect.runPromise(registry.status())

        expect(status.phase).toBe('unsupported')
        expect(status.supported).toBe(false)
        expect(status.configured).toBe(true)
        expect(status.url).toBeNull()
        expect(status.pullUrl).toBeNull()
        expect(status.reason).toContain('not a swarm member')
        expect(calls.reconcile).toEqual([])
        expect(JSON.stringify(status)).not.toContain('s3cret-embedded')
    })

    it('reports unsupported from a worker, which cannot create a service', async () => {
        const { registry } = makeFixture({ engine: { swarm: 'worker' } })

        const status = await Effect.runPromise(registry.status())

        expect(status.phase).toBe('unsupported')
        expect(status.reason).toContain('not a manager')
    })

    it('reports a running registry, its addresses, volume and measured storage', async () => {
        const { registry, calls } = makeFixture({
            rows: [row()],
            engine: {
                service: { id: 'svc-1', replicas: 1 },
                tasks: [{ state: 'running', containerId: 'container-1' }],
            },
        })

        const status = await Effect.runPromise(registry.status())

        expect(status).toMatchObject({
            phase: 'running',
            supported: true,
            configured: true,
            enabled: true,
            running: true,
            healthy: true,
            url: 'http://deployer-registry:5000',
            pullUrl: '127.0.0.1:5000',
            volumeName: EMBEDDED_REGISTRY_VOLUME_NAME,
            username: 'deployer',
            service: {
                name: 'deployer-registry',
                id: 'svc-1',
                runningTasks: 1,
                desiredTasks: 1,
            },
            storage: { usedBytes: 48 * 1024, reason: null },
            daemonTrust: {
                trusted: true,
                host: '127.0.0.1:5000',
                reason: null,
            },
        })
        expect(calls.exec[0]).toEqual([
            'du',
            '-sk',
            EMBEDDED_REGISTRY_STORAGE_PATH,
        ])
        expect(JSON.stringify(status)).not.toContain('s3cret-embedded')
    })

    it('degrades when the registry is running but the daemon does not trust it', async () => {
        const { registry } = makeFixture({
            rows: [row()],
            engine: {
                service: { id: 'svc-1', replicas: 1 },
                tasks: [{ state: 'running', containerId: 'container-1' }],
                registryConfig: { InsecureRegistryCIDRs: [] },
            },
        })

        const status = await Effect.runPromise(registry.status())

        expect(status.phase).toBe('degraded')
        expect(status.healthy).toBe(false)
        expect(status.daemonTrust.trusted).toBe(false)
        expect(status.reason).toContain('insecure-registries')
        expect(status.warnings.join(' ')).toContain('insecure-registries')
    })

    it('reports disabled before credentials exist and keeps a missing service explainable', async () => {
        const { registry } = makeFixture({ engine: { service: null } })

        const status = await Effect.runPromise(registry.status())

        expect(status.phase).toBe('disabled')
        expect(status.configured).toBe(false)
        expect(status.enabled).toBe(false)
        expect(status.service).toBeNull()
        expect(status.reason).toContain('not configured')
    })
})

describe('embedded registry credentials', () => {
    it('creates a sealed-row credential and an htpasswd secret, and never returns the password', async () => {
        const { registry, database, calls } = makeFixture({ engine: {} })

        const status = await Effect.runPromise(registry.enable())

        expect(database.rows).toHaveLength(1)
        const created = database.rows[0]
        expect(created).toMatchObject({
            host: '127.0.0.1:5000',
            username: 'deployer',
            isActive: true,
        })
        expect(created?.password.length).toBeGreaterThan(20)
        expect(calls.volumes).toEqual([EMBEDDED_REGISTRY_VOLUME_NAME])
        expect(calls.overlays).toEqual(['deployer-platform-overlay'])
        expect(calls.reconcile).toHaveLength(1)
        expect(status).toMatchObject({
            phase: 'enabled',
            configured: true,
            enabled: true,
            username: 'deployer',
        })
        expect(JSON.stringify(status)).not.toContain(created?.password)

        expect(calls.createdSecrets).toHaveLength(1)
        const secret = calls.createdSecrets[0]
        expect(secret?.name).toBe(
            embeddedRegistryHtpasswdSecretName(
                'deployer',
                created?.password ?? ''
            )
        )
        const [user, hash] = (secret?.data ?? '').trim().split(':')
        expect(user).toBe('deployer')
        expect(hash).toMatch(/^\$2[aby]\$/)
        await expect(
            Bun.password.verify(created?.password ?? '', hash ?? '')
        ).resolves.toBe(true)
    })

    it('is idempotent: enabling again keeps one row and reuses the generation', async () => {
        const { registry, database } = makeFixture({ engine: {} })

        const first = await Effect.runPromise(registry.enable())
        const password = database.rows[0]?.password
        const second = await Effect.runPromise(registry.enable())

        expect(first.username).toBe('deployer')
        expect(second.username).toBe('deployer')
        expect(database.rows).toHaveLength(1)
        expect(database.rows[0]?.password).toBe(password)
    })

    it('disables by deactivating the row and scaling the service to zero', async () => {
        const { registry, database, calls } = makeFixture({
            rows: [row()],
            engine: { service: { id: 'svc-1', replicas: 1 } },
        })

        const status = await Effect.runPromise(registry.disable())

        expect(database.rows[0]?.isActive).toBe(false)
        expect(calls.scale).toEqual([
            { name: 'deployer-registry', replicas: 0 },
        ])
        expect(status.phase).toBe('disabled')
        expect(status.enabled).toBe(false)
        expect(JSON.stringify(status)).not.toContain('s3cret-embedded')
    })

    it('rotates the sealed password and the htpasswd secret without revealing either', async () => {
        const previous = row({ password: 'old-password' })
        const oldSecret = embeddedRegistryHtpasswdSecretName(
            previous.username,
            previous.password
        )
        const { registry, database, calls } = makeFixture({
            rows: [previous],
            engine: {
                secrets: [oldSecret],
                service: { id: 'svc-1', replicas: 1 },
            },
        })

        const result = await Effect.runPromise(registry.rotateCredentials())

        const updated = database.rows[0]
        expect(updated?.password).not.toBe('old-password')
        expect(updated?.isActive).toBe(true)
        expect(result.username).toBe('deployer')
        expect(result.rotatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        expect(JSON.stringify(result)).not.toContain('old-password')
        expect(JSON.stringify(result)).not.toContain(updated?.password)

        expect(calls.createdSecrets).toHaveLength(1)
        const [user, hash] = (calls.createdSecrets[0]?.data ?? '')
            .trim()
            .split(':')
        expect(user).toBe('deployer')
        await expect(
            Bun.password.verify(updated?.password ?? '', hash ?? '')
        ).resolves.toBe(true)
        expect(calls.removedSecrets).toContain(oldSecret)
        expect(calls.reconcile.at(-1)?.secrets?.[0]?.source).toBe(
            calls.createdSecrets[0]?.name
        )
    })
})

describe('embedded registry connection test', () => {
    const running = {
        service: { id: 'svc-1', replicas: 1 },
        tasks: [{ state: 'running', containerId: 'container-1' }],
    } as const

    it('authenticates against /v2/ over the mesh and reports the status', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(new Response(null, { status: 200 }))
        )
        const { registry } = makeFixture({
            rows: [row()],
            engine: running,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        })

        const result = await Effect.runPromise(registry.testConnection())

        expect(result).toMatchObject({
            reachable: true,
            status: 200,
            detail: null,
        })
        expect(fetchImpl).toHaveBeenCalledTimes(1)
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit,
        ]
        expect(url).toBe('http://deployer-registry:5000/v2/')
        expect((init.headers as Record<string, string>).authorization).toBe(
            `Basic ${Buffer.from('deployer:s3cret-embedded').toString('base64')}`
        )
        expect(JSON.stringify(result)).not.toContain('s3cret-embedded')
    })

    it('reports a rejected credential without leaking it', async () => {
        const { registry } = makeFixture({
            rows: [row()],
            engine: running,
            fetchImpl: (() =>
                Promise.resolve(
                    new Response(null, { status: 401 })
                )) as unknown as typeof fetch,
        })

        const result = await Effect.runPromise(registry.testConnection())

        expect(result.reachable).toBe(false)
        expect(result.status).toBe(401)
        expect(result.detail).toContain('rejected')
        expect(JSON.stringify(result)).not.toContain('s3cret-embedded')
    })
})

describe('RegistryCredentials reads the embedded row', () => {
    it('resolves pull auth for the embedded image host through the existing source', async () => {
        const rows = [row()]
        const fakeDb = {
            use: (fn: (db: unknown) => Promise<unknown>) =>
                Effect.promise(() =>
                    fn({
                        select: () => ({
                            from: () => Promise.resolve(rows),
                        }),
                    })
                ),
        }
        const credentials = provideTo(
            new RegistryCredentials.live(),
            (effect) =>
                effect.pipe(
                    Effect.provideService(RuntimeDb, fakeDb as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                )
        )

        await expect(
            Effect.runPromise(
                credentials.authForImage('127.0.0.1:5000/acme/app:1')
            )
        ).resolves.toEqual({
            username: 'deployer',
            password: 's3cret-embedded',
            serveraddress: '127.0.0.1:5000',
        })
    })

    it('does not list the disabled embedded row as a usable credential', async () => {
        const rows = [row({ isActive: false })]
        const fakeDb = {
            use: (fn: (db: unknown) => Promise<unknown>) =>
                Effect.promise(() =>
                    fn({
                        select: () => ({
                            from: () => Promise.resolve(rows),
                        }),
                    })
                ),
        }
        const credentials = provideTo(
            new RegistryCredentials.live(),
            (effect) =>
                effect.pipe(
                    Effect.provideService(RuntimeDb, fakeDb as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                )
        )

        await expect(Effect.runPromise(credentials.list())).resolves.toEqual([])
    })
})
