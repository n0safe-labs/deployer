import {
    mkdtemp,
    readdir,
    readFile,
    stat,
    utimes,
    writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

import { Effect, Logger, References } from 'effect'
import { describe, expect, it } from 'vitest'
import { parse, stringify } from 'yaml'

import {
    MANAGED_CONFIG_FILE,
    ManagedIngressConfigPublisher,
    NoopIngressConfigPublisher,
    type ManagedIngressConfigPublisherShape,
} from './managed-ingress-config-publisher.service'

import type { TraefikIngressConfigServiceShape } from '../traefik-ingress-config/traefik-ingress-config.service'
import type { EnvService } from '../../../../../config/env/env.module'

type DynamicConfig = {
    http: {
        routers: Record<string, unknown>
        services: Record<string, unknown>
    }
}

const config = {
    buildDynamicConfig: () =>
        Effect.succeed({
            http: {
                routers: {
                    'platform-api-local': { rule: 'Host(`api.local`)' },
                },
                services: {},
            },
        }),
} as unknown as TraefikIngressConfigServiceShape

const configOf = (value: DynamicConfig): TraefikIngressConfigServiceShape =>
    ({
        buildDynamicConfig: () => Effect.succeed(value),
    }) as unknown as TraefikIngressConfigServiceShape

/** The actual platform service names the lanes builder emits. */
const laneConfig = (options: { extra?: boolean } = {}): DynamicConfig => {
    const routers: Record<string, unknown> = {
        'platform-api-local': {
            rule: 'Host(`api.deployer.localhost`)',
            service: 'platform-api-svc',
            entryPoints: ['web'],
        },
        'platform-web-local': {
            rule: 'Host(`web.deployer.localhost`)',
            service: 'platform-web-svc',
            entryPoints: ['web'],
        },
        'platform-web-console-local': {
            rule: '(Host(`api.deployer.localhost`) || Host(`web.deployer.localhost`)) && PathPrefix(`/manage/web-app`)',
            service: 'platform-web-console-svc',
            middlewares: ['strip-prefix-console'],
            entryPoints: ['web'],
        },
        'platform-setup-local': {
            rule: 'Host(`setup.deployer.localhost`)',
            service: 'platform-setup-svc',
            entryPoints: ['web'],
            priority: 3000,
        },
    }
    const services: Record<string, unknown> = {
        'platform-api-svc': {
            loadBalancer: {
                servers: [{ url: 'http://deployer-api:3005' }],
            },
        },
        'platform-web-svc': {
            loadBalancer: {
                servers: [{ url: 'http://deployer-managed-web:3000' }],
            },
        },
        'platform-web-console-svc': {
            loadBalancer: {
                servers: [{ url: 'http://deployer-api:3005' }],
            },
        },
        'platform-setup-svc': {
            loadBalancer: {
                servers: [{ url: 'http://deployer-api:3005' }],
            },
        },
    }
    if (options.extra === true) {
        routers['platform-extra-local'] = {
            rule: 'Host(`extra.deployer.localhost`)',
            service: 'platform-extra-svc',
            entryPoints: ['web'],
        }
        services['platform-extra-svc'] = {
            loadBalancer: { servers: [{ url: 'http://extra:3000' }] },
        }
    }
    return { http: { routers, services } }
}

const envOf = (values: Record<string, string>) =>
    ({ get: (key: string) => values[key] }) as unknown as EnvService

const tempDir = () => mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'lanes-'))

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({ level: String(logLevel), message: String(message) })
        }),
    ])
    return { layer, entries }
}

/** The fake config yields nothing, so the requirement channel is only a type. */
const publish = (
    service: ManagedIngressConfigPublisherShape,
    logs?: ReturnType<typeof captureLogs>
): Promise<boolean> => {
    const effect = service.publish() as unknown as Effect.Effect<boolean>
    if (logs === undefined) return Effect.runPromise(effect)
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(References.MinimumLogLevel, 'Debug'),
            Effect.provide(logs.layer)
        ) as unknown as Effect.Effect<boolean>
    )
}

describe('ManagedIngressConfigPublisher', () => {
    it('writes the same dynamic config the HTTP endpoint serves', async () => {
        const dir = await tempDir()
        const service = new ManagedIngressConfigPublisher.live(
            envOf({
                TRAEFIK_CONFIG_BASE_PATH: dir,
            }),
            config
        )

        await expect(publish(service)).resolves.toBe(true)

        const written = parse(
            await readFile(join(dir, MANAGED_CONFIG_FILE), 'utf8')
        ) as { http: { routers: Record<string, unknown> } }
        expect(Object.keys(written.http.routers)).toEqual([
            'platform-api-local',
        ])
    })

    it('logs owner, counts and file on change, and leaves an unchanged sweep as a debug no-op', async () => {
        const dir = await tempDir()
        const target = join(dir, MANAGED_CONFIG_FILE)
        const service = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(laneConfig())
        )

        const firstLogs = captureLogs()
        await expect(publish(service, firstLogs)).resolves.toBe(true)
        const firstInfo = firstLogs.entries.filter(
            (entry) => entry.level === 'Info'
        )
        expect(firstInfo).toHaveLength(1)
        expect(firstInfo[0]?.message).toBe(
            `Ingress routes published by managed-ingress-config-publisher (changed: 4 routers, 4 services): ${target}`
        )

        const marker = new Date(1_700_000_000_000)
        await utimes(target, marker, marker)
        const before = await stat(target)

        const secondLogs = captureLogs()
        await expect(publish(service, secondLogs)).resolves.toBe(true)
        const after = await stat(target)
        expect(after.mtimeMs).toBe(before.mtimeMs)
        expect(
            secondLogs.entries.filter((entry) => entry.level === 'Info')
        ).toHaveLength(0)
        const debug = secondLogs.entries.filter(
            (entry) => entry.level === 'Debug'
        )
        expect(debug).toHaveLength(1)
        expect(debug[0]?.message).toContain('managed-ingress-config-publisher')
        expect(debug[0]?.message).toContain(target)
        expect(await readdir(dir)).toEqual([MANAGED_CONFIG_FILE])
    })

    it('treats an existing identical file as unchanged for a fresh publisher instance', async () => {
        const dir = await tempDir()
        const target = join(dir, MANAGED_CONFIG_FILE)
        const first = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(laneConfig())
        )
        await expect(publish(first)).resolves.toBe(true)

        const marker = new Date(1_700_000_000_000)
        await utimes(target, marker, marker)
        const before = await stat(target)

        const restarted = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(laneConfig())
        )
        const logs = captureLogs()
        await expect(publish(restarted, logs)).resolves.toBe(true)

        const after = await stat(target)
        expect(after.mtimeMs).toBe(before.mtimeMs)
        expect(
            logs.entries.filter((entry) => entry.level === 'Info')
        ).toHaveLength(0)
        expect(await readdir(dir)).toEqual([MANAGED_CONFIG_FILE])
    })

    it('rewrites when the derived config changes', async () => {
        const dir = await tempDir()
        const target = join(dir, MANAGED_CONFIG_FILE)
        let current = laneConfig()
        const builder = {
            buildDynamicConfig: () => Effect.succeed(current),
        } as unknown as TraefikIngressConfigServiceShape
        const service = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            builder
        )

        await expect(publish(service)).resolves.toBe(true)
        const first = await readFile(target, 'utf8')

        current = laneConfig({ extra: true })
        const logs = captureLogs()
        await expect(publish(service, logs)).resolves.toBe(true)
        const second = await readFile(target, 'utf8')

        expect(second).not.toBe(first)
        expect(second).toBe(stringify(current))
        const info = logs.entries.find((entry) => entry.level === 'Info')
        expect(info?.message).toContain('5 routers, 5 services')
        expect(info?.message).toContain(target)
        expect(await readdir(dir)).toEqual([MANAGED_CONFIG_FILE])
    })

    it('serializes concurrent publish calls into one valid YAML file with no artifacts', async () => {
        const dir = await tempDir()
        const target = join(dir, MANAGED_CONFIG_FILE)
        const configA = laneConfig()
        const configB = laneConfig({ extra: true })
        const publisherA = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(configA)
        )
        const publisherB = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(configB)
        )
        const logs = captureLogs()

        const results = await Promise.all([
            ...Array.from({ length: 4 }, () => publish(publisherA, logs)),
            ...Array.from({ length: 4 }, () => publish(publisherB, logs)),
        ])

        expect(results.every((result) => result === true)).toBe(true)
        const contents = await readFile(target, 'utf8')
        expect([stringify(configA), stringify(configB)]).toContain(contents)
        const parsed = parse(contents) as DynamicConfig
        expect(Object.keys(parsed.http.routers).length).toBeGreaterThan(0)
        expect(Object.keys(parsed.http.services).length).toBeGreaterThan(0)
        expect(await readdir(dir)).toEqual([MANAGED_CONFIG_FILE])
    })

    it('keeps service names unique across the dynamic config files and disjoint from handover names', async () => {
        const dir = await tempDir()
        const handoverServices = [
            'setup-handover-api-svc',
            'setup-handover-web-svc',
            'setup-handover-setup-svc',
        ] as const
        const handoverDoc = (router: string, service: string, url: string) =>
            stringify({
                http: {
                    routers: {
                        [router]: {
                            rule: `Host(\`${router}.localhost\`)`,
                            service,
                            entryPoints: ['web'],
                        },
                    },
                    services: {
                        [service]: {
                            loadBalancer: { servers: [{ url }] },
                        },
                    },
                },
            })
        await writeFile(
            join(dir, 'dynamic-api.yml'),
            handoverDoc(
                'platform-api',
                handoverServices[0],
                'http://deployer-api:3005'
            )
        )
        await writeFile(
            join(dir, 'dynamic-web.yml'),
            handoverDoc(
                'platform-web',
                handoverServices[1],
                'http://deployer-managed-web:3000'
            )
        )
        await writeFile(
            join(dir, 'dynamic-setup.yml'),
            handoverDoc(
                'platform-setup',
                handoverServices[2],
                'http://deployer-api:3005'
            )
        )
        const service = new ManagedIngressConfigPublisher.live(
            envOf({ TRAEFIK_CONFIG_BASE_PATH: dir }),
            configOf(laneConfig())
        )
        await expect(publish(service)).resolves.toBe(true)

        const files = [
            'dynamic-api.yml',
            'dynamic-web.yml',
            'dynamic-setup.yml',
            MANAGED_CONFIG_FILE,
        ]
        const parsed = await Promise.all(
            files.map(async (name) => {
                const doc = parse(await readFile(join(dir, name), 'utf8')) as {
                    http?: {
                        routers?: Record<string, { service?: string }>
                        services?: Record<string, unknown>
                    }
                }
                return {
                    name,
                    services: Object.keys(doc.http?.services ?? {}),
                    routers: doc.http?.routers ?? {},
                }
            })
        )

        const lanes = parsed.find((file) => file.name === MANAGED_CONFIG_FILE)
        expect(lanes).toBeDefined()
        const laneServices = lanes?.services ?? []
        expect(laneServices.length).toBeGreaterThan(0)
        expect(new Set(laneServices).size).toBe(laneServices.length)
        for (const serviceName of laneServices) {
            expect(serviceName.startsWith('setup-handover-')).toBe(false)
            expect(handoverServices).not.toContain(serviceName)
        }
        for (const file of parsed) {
            for (const router of Object.values(file.routers)) {
                if (router.service !== undefined) {
                    expect(file.services).toContain(router.service)
                }
            }
        }

        const allServices = parsed.flatMap((file) => file.services)
        expect(new Set(allServices).size).toBe(allServices.length)
        expect((await readdir(dir)).sort()).toEqual([...files].sort())
    })

    it('is a no-op for the platform/swarm provider (Traefik polls the endpoint)', async () => {
        const service = new NoopIngressConfigPublisher()

        await expect(publish(service)).resolves.toBe(false)
    })

    it('does nothing when the config volume is not mounted here', async () => {
        const service = new ManagedIngressConfigPublisher.live(
            envOf({
                TRAEFIK_CONFIG_BASE_PATH: '/definitely/not/a/mounted/volume',
            }),
            config
        )

        await expect(publish(service)).resolves.toBe(false)
    })
})
