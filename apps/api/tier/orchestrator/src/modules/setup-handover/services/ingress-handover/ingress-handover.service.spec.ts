import {
    mkdtemp,
    readFile,
    readdir,
    rm,
    stat,
    utimes,
    writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Logger } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { testEnvService } from '@/test-support/env'

import { IngressHandoverService } from './ingress-handover.service'

function captureLogs(): () => string[] {
    const spy = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
    return () => spy.mock.calls.map((call) => String(call[0]))
}

/**
 * Minimal parser for the flat Traefik documents this service emits and the
 * `dynamic-lanes.yml` fixture below. The orchestrator does not depend on a YAML
 * package, so extract the `http.routers` / `http.services` structure we need:
 * service names and each router's `service` reference.
 */
function parseDynamic(yaml: string): {
    routers: Record<string, { service: string | null }>
    services: Record<string, true>
} {
    const routers: Record<string, { service: string | null }> = {}
    const services: Record<string, true> = {}
    let section: 'routers' | 'services' | null = null
    let router: string | null = null

    for (const line of yaml.split('\n')) {
        if (line === 'http:') {
            section = null
            router = null
            continue
        }

        const sectionMatch = /^ {2}([A-Za-z0-9._-]+):$/.exec(line)
        if (sectionMatch) {
            const name = sectionMatch[1]
            if (name === 'routers') section = 'routers'
            else if (name === 'services') section = 'services'
            else section = null
            router = null
            continue
        }

        const entry = /^ {4}([A-Za-z0-9._-]+):$/.exec(line)
        if (entry && section !== null) {
            const name = entry[1] ?? ''
            if (section === 'routers') {
                router = name
                routers[name] = { service: null }
            } else {
                services[name] = true
            }
            continue
        }

        if (section === 'routers' && router !== null) {
            const serviceMatch = /^ {6}service: ([A-Za-z0-9._-]+)$/.exec(line)
            const current = routers[router]
            if (serviceMatch && current) {
                current.service = serviceMatch[1] ?? null
            }
        }
    }

    return { routers, services }
}

const LANES_FIXTURE = `http:
  routers:
    platform-api-local:
      rule: Host(\`api.local\`)
      service: platform-api-svc
    platform-web-local:
      rule: Host(\`web.local\`)
      service: platform-web-svc
    platform-web-console-local:
      rule: Host(\`console.local\`)
      service: platform-web-console-svc
    platform-setup-redirect-local:
      rule: Host(\`setup.local\`)
      service: platform-setup-svc
    pub-example:
      rule: Host(\`example.local\`)
      service: pub-example-svc
  services:
    platform-api-svc:
      loadBalancer:
        servers:
          - url: "http://deployer-api:3005"
    platform-web-svc:
      loadBalancer:
        servers:
          - url: "http://deployer-web:3000"
    platform-web-console-svc:
      loadBalancer:
        servers:
          - url: "http://deployer-web:3000"
    platform-setup-svc:
      loadBalancer:
        servers:
          - url: "http://deployer-api:3005"
    pub-example-svc:
      loadBalancer:
        servers:
          - url: "http://deployer-api:3005"
`

const LEGACY_API_FIXTURE = `# legacy handover file
http:
  routers:
    platform-api:
      rule: "Host(\`api.deployer.localhost\`)"
      service: platform-api-svc
      entryPoints:
        - web
  services:
    platform-api-svc:
      loadBalancer:
        servers:
          - url: "http://legacy-api:3005"
`

const LEGACY_WEB_FIXTURE = `# legacy handover file
http:
  routers:
    platform-web:
      rule: "Host(\`web.deployer.localhost\`)"
      service: platform-web-svc
      entryPoints:
        - web
  services:
    platform-web-svc:
      loadBalancer:
        servers:
          - url: "http://legacy-web:3000"
`

const LEGACY_SETUP_FIXTURE = `# legacy wizard route
http:
  routers:
    platform-setup:
      rule: "Host(\`setup.deployer.localhost\`)"
      service: platform-setup-svc
      middlewares:
        - platform-setup-done
      entryPoints:
        - web
      priority: 3000
  middlewares:
    platform-setup-done:
      replacePath:
        path: /setup/done
  services:
    platform-setup-svc:
      loadBalancer:
        servers:
          - url: "http://setup:3016"
`

/**
 * The handover writes the two files that decide who owns each hostname. Both
 * invariants it must satisfy are about CONTINUITY, so the assertions are about
 * the file's CONTENT (which router, which backend) rather than about the call:
 *
 *   1. `api.<host>` is retargeted, never deleted — the router must exist in the
 *      file on every write, because a missing router is a Traefik 404.
 *   2. `setup.<host>` is rewritten, never deleted — same reason, for the
 *      operator who bookmarked the wizard.
 *
 * The real filesystem is used (a temp dir), not a mocked `fs`: the failure this
 * guards against is a MALFORMED FILE, and a mock would happily accept one.
 */
describe('IngressHandoverService', () => {
    let dir: string
    let ingress: IngressHandoverService['Service']

    beforeEach(async () => {
        dir = await mkdtemp(path.join(tmpdir(), 'setup-ingress-'))
        ingress = new IngressHandoverService.live(
            testEnvService({ TRAEFIK_CONFIG_BASE_PATH: dir })
        )
    })

    afterEach(async () => {
        vi.restoreAllMocks()
        await rm(dir, { recursive: true, force: true })
    })

    /** Read a written file, or `null` when it was never created. */
    async function read(name: string): Promise<string | null> {
        try {
            return await readFile(path.join(dir, name), 'utf8')
        } catch {
            return null
        }
    }

    async function expectNoTempOrLockFiles(): Promise<void> {
        const entries = await readdir(dir)
        expect(
            entries.filter(
                (entry) => entry.endsWith('.tmp') || entry.endsWith('.lock')
            )
        ).toEqual([])
    }

    async function expectUniqueServicesAcross(
        files: readonly string[]
    ): Promise<Map<string, string>> {
        const parsedFiles = await Promise.all(
            files.map(async (name) => {
                const yaml = await readFile(path.join(dir, name), 'utf8')
                return [name, parseDynamic(yaml)] as const
            })
        )

        const seen = new Map<string, string>()
        for (const [name, parsed] of parsedFiles) {
            expect(Object.keys(parsed.services).length).toBeGreaterThan(0)

            for (const serviceName of Object.keys(parsed.services)) {
                expect(
                    seen.get(serviceName),
                    `${serviceName} defined in both ${seen.get(serviceName) ?? ''} and ${name}`
                ).toBeUndefined()
                seen.set(serviceName, name)
            }

            for (const [routerName, router] of Object.entries(parsed.routers)) {
                expect(
                    router.service,
                    `${name}: router ${routerName} has no service`
                ).not.toBeNull()
                expect(
                    parsed.services[router.service ?? ''],
                    `${name}: router ${routerName} references missing service ${String(router.service)}`
                ).toBe(true)
            }
        }

        return seen
    }

    describe('hostname grammar', () => {
        it('uses the unprefixed form when DEPLOYER_PREFIX is empty', () => {
            expect(ingress.apiHostname()).toBe('api.deployer.localhost')
            expect(ingress.setupHostname()).toBe('setup.deployer.localhost')
        })

        it('inserts the prefix after the service label', () => {
            const prefixed = new IngressHandoverService.live(
                testEnvService({
                    TRAEFIK_CONFIG_BASE_PATH: dir,
                    DEPLOYER_PREFIX: 'acme',
                })
            )

            // The prefix goes in the MIDDLE: `setup.acme.deployer.localhost`. Building
            // it any other way (`acme.setup.…`) would resolve to nothing.
            expect(prefixed.apiHostname()).toBe('api.acme.deployer.localhost')
            expect(prefixed.setupHostname()).toBe(
                'setup.acme.deployer.localhost'
            )
        })
    })

    describe('pointApiAt', () => {
        it('creates the api router pointing at the backend', async () => {
            await ingress.pointApiAt('http://bff:3005')

            const yaml = await read('dynamic-api.yml')

            expect(yaml).toContain('platform-api:')
            expect(yaml).toContain('setup-handover-api-svc:')
            expect(yaml).toContain('http://bff:3005')
            expect(yaml).toContain('Host(`api.deployer.localhost`)')
        })

        it('RETARGETS rather than appending, keeping one router per name', async () => {
            await ingress.pointApiAt('http://bff:3005')
            await ingress.pointApiAt('http://svc-bff:3005')

            const yaml = await read('dynamic-api.yml')

            // The whole point of the swap: the operator must see ONE router with the
            // NEW backend. Two `platform-api` routers would be a Traefik config error,
            // and the old backend would keep winning on reload order.
            expect(yaml?.match(/platform-api:/g)).toHaveLength(1)
            expect(yaml).toContain('http://svc-bff:3005')
            expect(yaml).not.toContain('http://bff:3005')
        })

        it('leaves no temp file behind', async () => {
            await ingress.pointApiAt('http://bff:3005')

            // The write is temp-file + rename for atomicity; a leftover `.tmp` would
            // be a file Traefik's watcher might read and fail on.
            expect(await read('dynamic-api.yml.tmp')).toBeNull()
        })

        it('retargets and rolls back without duplicate routers or services', async () => {
            await ingress.pointApiAt('http://backend-a:3005')
            await ingress.pointApiAt('http://backend-b:3005')
            await ingress.pointApiAt('http://backend-a:3005')

            const yaml = await read('dynamic-api.yml')
            expect(yaml).not.toBeNull()

            const document = yaml ?? ''
            const parsed = parseDynamic(document)
            expect(Object.keys(parsed.routers)).toEqual(['platform-api'])
            expect(Object.keys(parsed.services)).toEqual([
                'setup-handover-api-svc',
            ])
            expect(parsed.routers['platform-api']?.service).toBe(
                'setup-handover-api-svc'
            )
            expect(document.match(/platform-api:/g)).toHaveLength(1)
            expect(document.match(/setup-handover-api-svc:/g)).toHaveLength(1)
            expect(document).toContain('http://backend-a:3005')
            expect(document).not.toContain('http://backend-b:3005')
            await expectNoTempOrLockFiles()
        })
    })

    describe('pointSetupAtSelf', () => {
        it('routes the setup host to this app, so the wizard is reachable while it runs', async () => {
            await ingress.pointSetupAtSelf()

            const yaml = await read('dynamic-setup.yml')

            expect(yaml).toContain('platform-setup:')
            expect(yaml).toContain('setup-handover-setup-svc:')
            expect(yaml).toContain('Host(`setup.deployer.localhost`)')
            // The network ALIAS with the app's real port: Traefik resolves this over
            // the docker network, where the public hostname would mean nothing.
            expect(yaml).toContain('http://setup:3016')
        })

        it('uses the CONFIGURED port rather than a hardcoded one', async () => {
            const custom = new IngressHandoverService.live(
                testEnvService({
                    TRAEFIK_CONFIG_BASE_PATH: dir,
                    SETUP_APP_PORT: '4444',
                })
            )

            await custom.pointSetupAtSelf()

            // A hardcoded 3016 would silently disagree with a container that bound
            // something else, and the symptom would be a Traefik 502.
            expect(await read('dynamic-setup.yml')).toContain(
                'http://setup:4444'
            )
        })

        it('is superseded by the done-page write rather than leaving two routers', async () => {
            await ingress.pointSetupAtSelf()
            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            const yaml = await read('dynamic-setup.yml')

            // Boot writes the wizard, handover rewrites to the done page. ONE router
            // per name, or the reload order decides which backend wins.
            expect(yaml?.match(/platform-setup:/g)).toHaveLength(1)
            expect(yaml).toContain('/setup/done')
            expect(yaml).not.toContain('http://setup:3016')
        })

        it('does NOT throw when the config directory is unwritable', async () => {
            // A failure here must not restart-loop the container: the process still
            // serves on its internal port, where the healthcheck and the handover
            // reach it, and the handover retries the same write later.
            const broken = new IngressHandoverService.live(
                testEnvService({
                    TRAEFIK_CONFIG_BASE_PATH: '/proc/nonexistent/read-only',
                })
            )

            await expect(broken.bootstrap()).resolves.toBeUndefined()
        })
    })

    describe('pointSetupAtDonePage', () => {
        it("points the setup host at the API's done page", async () => {
            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            const yaml = await read('dynamic-setup.yml')

            expect(yaml).toContain('platform-setup:')
            expect(yaml).toContain('setup-handover-setup-svc:')
            expect(yaml).toContain('Host(`setup.deployer.localhost`)')
            // The path matters as much as the host: this is the page the operator
            // lands on. It is a `replacePath` middleware because Traefik does not
            // prefix a request with the server URL's path — the backend stays the
            // bare origin and `/anything` is rewritten to the controller's path.
            expect(yaml).toContain('platform-setup-done:')
            expect(yaml).toContain('path: /setup/done')
            expect(yaml).toContain('url: "http://svc-bff:3005"')
        })

        it('gives the setup router a priority above the API console router', async () => {
            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            const yaml = await read('dynamic-setup.yml')

            // >2000, the console router's priority. Equal or lower and a future API
            // rule could shadow the setup hostname.
            expect(yaml).toMatch(/priority:\s*(\d+)/)
            const priority = Number(
                /priority:\s*(\d+)/.exec(yaml ?? '')?.[1] ?? '0'
            )
            expect(priority).toBeGreaterThan(2000)
        })
    })

    describe('write log semantics', () => {
        it('logs the first api and setup writes as created', async () => {
            const logs = captureLogs()

            await ingress.pointApiAt('http://bff:3005')
            await ingress.pointSetupAtSelf()

            expect(logs()).toContain(
                `Ingress created by setup-handover: api → http://bff:3005 (${path.join(dir, 'dynamic-api.yml')})`
            )
            expect(logs()).toContain(
                `Ingress created by setup-handover: setup → this app (http://setup:3016) (${path.join(dir, 'dynamic-setup.yml')})`
            )
        })

        it('logs a second api write as retargeted with old and new backends', async () => {
            const logs = captureLogs()

            await ingress.pointApiAt('http://bff:3005')
            await ingress.pointApiAt('http://svc-bff:3005')

            expect(logs()).toContain(
                `Ingress retargeted by setup-handover: api → http://svc-bff:3005 (was http://bff:3005) (${path.join(dir, 'dynamic-api.yml')})`
            )
            expect(logs()).not.toContain(
                `Ingress created by setup-handover: api → http://svc-bff:3005 (${path.join(dir, 'dynamic-api.yml')})`
            )
        })

        it('logs the setup done write as retargeted from the wizard backend', async () => {
            const logs = captureLogs()

            await ingress.pointSetupAtSelf()
            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            expect(logs()).toContain(
                `Ingress retargeted by setup-handover: setup → http://svc-bff:3005/setup/done (replacePath) (was http://setup:3016) (${path.join(dir, 'dynamic-setup.yml')})`
            )
        })

        it('does not log created or retargeted for identical content', async () => {
            await ingress.pointApiAt('http://bff:3005')
            const logs = captureLogs()

            await ingress.pointApiAt('http://bff:3005')

            expect(
                logs().filter(
                    (line) =>
                        line.includes('Ingress created by setup-handover') ||
                        line.includes('Ingress retargeted by setup-handover')
                )
            ).toEqual([])
        })
    })

    describe('idempotency', () => {
        const cases: {
            name: string
            file: string
            router: string
            service: string
            call: (service: IngressHandoverService['Service']) => Promise<void>
        }[] = [
            {
                name: 'pointApiAt',
                file: 'dynamic-api.yml',
                router: 'platform-api',
                service: 'setup-handover-api-svc',
                call: (service) => service.pointApiAt('http://bff:3005'),
            },
            {
                name: 'pointSetupAtSelf',
                file: 'dynamic-setup.yml',
                router: 'platform-setup',
                service: 'setup-handover-setup-svc',
                call: (service) => service.pointSetupAtSelf(),
            },
            {
                name: 'pointSetupAtDonePage',
                file: 'dynamic-setup.yml',
                router: 'platform-setup',
                service: 'setup-handover-setup-svc',
                call: (service) =>
                    service.pointSetupAtDonePage('http://svc-bff:3005'),
            },
            {
                name: 'pointWebAtTarget',
                file: 'dynamic-web.yml',
                router: 'platform-web',
                service: 'setup-handover-web-svc',
                call: (service) => service.pointWebAtTarget('web'),
            },
        ]

        for (const testCase of cases) {
            it(`${testCase.name} does not rewrite identical content`, async () => {
                await testCase.call(ingress)

                const filePath = path.join(dir, testCase.file)
                const first = await readFile(filePath, 'utf8')

                const old = new Date('2020-01-01T00:00:00.000Z')
                await utimes(filePath, old, old)
                const before = await stat(filePath)

                await testCase.call(ingress)

                const after = await stat(filePath)
                expect(after.mtimeMs).toBe(before.mtimeMs)
                expect(await readFile(filePath, 'utf8')).toBe(first)

                const parsed = parseDynamic(first)
                expect(Object.keys(parsed.routers)).toEqual([testCase.router])
                expect(Object.keys(parsed.services)).toEqual([testCase.service])
                expect(parsed.routers[testCase.router]?.service).toBe(
                    testCase.service
                )
                await expectNoTempOrLockFiles()
            })
        }
    })

    describe('concurrent writes', () => {
        it('serialises two instances writing the same file', async () => {
            const other = new IngressHandoverService.live(
                testEnvService({ TRAEFIK_CONFIG_BASE_PATH: dir })
            )

            await Promise.all([
                ingress.pointApiAt('http://backend-a:3005'),
                other.pointApiAt('http://backend-b:3005'),
            ])

            const yaml = await read('dynamic-api.yml')
            expect(yaml).not.toBeNull()

            const document = yaml ?? ''
            const parsed = parseDynamic(document)
            expect(Object.keys(parsed.routers)).toEqual(['platform-api'])
            expect(Object.keys(parsed.services)).toEqual([
                'setup-handover-api-svc',
            ])
            expect(parsed.routers['platform-api']?.service).toBe(
                'setup-handover-api-svc'
            )

            const backend = /- url: "([^"]+)"/.exec(document)?.[1]
            expect([
                'http://backend-a:3005',
                'http://backend-b:3005',
            ]).toContain(backend)
            expect(document.match(/- url:/g)).toHaveLength(1)
            await expectNoTempOrLockFiles()
        })
    })

    describe('service name uniqueness', () => {
        it('does not collide with managed dynamic-lanes services', async () => {
            const target = new IngressHandoverService.live(
                testEnvService({
                    TRAEFIK_CONFIG_BASE_PATH: dir,
                    DEPLOYER_WEB_TARGET: 'web',
                })
            )

            await target.pointApiAt('http://bff:3005')
            await target.pointWebAtTarget('web')
            await target.pointSetupAtDonePage('http://svc-bff:3005')
            await writeFile(
                path.join(dir, 'dynamic-lanes.yml'),
                LANES_FIXTURE,
                'utf8'
            )

            const files = [
                'dynamic-api.yml',
                'dynamic-web.yml',
                'dynamic-setup.yml',
                'dynamic-lanes.yml',
            ]
            const seen = await expectUniqueServicesAcross(files)

            expect(seen.get('setup-handover-api-svc')).toBe('dynamic-api.yml')
            expect(seen.get('setup-handover-web-svc')).toBe('dynamic-web.yml')
            expect(seen.get('setup-handover-setup-svc')).toBe(
                'dynamic-setup.yml'
            )
        })
    })

    describe('legacy service-name migration', () => {
        const handoverFiles = [
            'dynamic-api.yml',
            'dynamic-web.yml',
            'dynamic-setup.yml',
        ] as const

        it('migrates legacy handover files during configured-node withdraw', async () => {
            await writeFile(
                path.join(dir, 'dynamic-api.yml'),
                LEGACY_API_FIXTURE,
                'utf8'
            )
            await writeFile(
                path.join(dir, 'dynamic-web.yml'),
                LEGACY_WEB_FIXTURE,
                'utf8'
            )
            await writeFile(
                path.join(dir, 'dynamic-lanes.yml'),
                LANES_FIXTURE,
                'utf8'
            )

            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            const api = await read('dynamic-api.yml')
            const web = await read('dynamic-web.yml')
            const setup = await read('dynamic-setup.yml')

            expect(api).toBe(
                LEGACY_API_FIXTURE.replaceAll(
                    'platform-api-svc',
                    'setup-handover-api-svc'
                )
            )
            expect(web).toBe(
                LEGACY_WEB_FIXTURE.replaceAll(
                    'platform-web-svc',
                    'setup-handover-web-svc'
                )
            )
            expect(api).toContain('http://legacy-api:3005')
            expect(api).not.toContain('platform-api-svc')
            expect(web).toContain('http://legacy-web:3000')
            expect(web).not.toContain('platform-web-svc')
            expect(setup).toContain('setup-handover-setup-svc:')
            expect(setup).toContain('url: "http://svc-bff:3005"')
            expect(setup).not.toContain('platform-setup-svc')
            expect(await read('dynamic-lanes.yml')).toBe(LANES_FIXTURE)

            const seen = await expectUniqueServicesAcross([
                ...handoverFiles,
                'dynamic-lanes.yml',
            ])
            expect(seen.get('setup-handover-api-svc')).toBe('dynamic-api.yml')
            expect(seen.get('setup-handover-web-svc')).toBe('dynamic-web.yml')
            expect(seen.get('setup-handover-setup-svc')).toBe(
                'dynamic-setup.yml'
            )
            await expectNoTempOrLockFiles()

            const old = new Date('2020-01-01T00:00:00.000Z')
            const before = new Map<string, number>()
            const contents = new Map<string, string | null>()
            for (const name of handoverFiles) {
                const filePath = path.join(dir, name)
                await utimes(filePath, old, old)
                before.set(name, (await stat(filePath)).mtimeMs)
                contents.set(name, await read(name))
            }

            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            for (const name of handoverFiles) {
                expect((await stat(path.join(dir, name))).mtimeMs).toBe(
                    before.get(name)
                )
                expect(await read(name)).toBe(contents.get(name))
            }
            await expectNoTempOrLockFiles()
        })

        it('migrates legacy siblings even when the setup write is unchanged', async () => {
            await ingress.pointSetupAtDonePage('http://svc-bff:3005')
            const setupFile = path.join(dir, 'dynamic-setup.yml')
            const setupBefore = await readFile(setupFile, 'utf8')
            const old = new Date('2020-01-01T00:00:00.000Z')
            await utimes(setupFile, old, old)
            const before = await stat(setupFile)

            await writeFile(
                path.join(dir, 'dynamic-api.yml'),
                LEGACY_API_FIXTURE,
                'utf8'
            )
            await writeFile(
                path.join(dir, 'dynamic-web.yml'),
                LEGACY_WEB_FIXTURE,
                'utf8'
            )

            await ingress.pointSetupAtDonePage('http://svc-bff:3005')

            expect((await stat(setupFile)).mtimeMs).toBe(before.mtimeMs)
            expect(await read('dynamic-setup.yml')).toBe(setupBefore)
            expect(await read('dynamic-api.yml')).toBe(
                LEGACY_API_FIXTURE.replaceAll(
                    'platform-api-svc',
                    'setup-handover-api-svc'
                )
            )
            expect(await read('dynamic-web.yml')).toBe(
                LEGACY_WEB_FIXTURE.replaceAll(
                    'platform-web-svc',
                    'setup-handover-web-svc'
                )
            )
            await expectNoTempOrLockFiles()
        })

        it('migrates legacy dynamic-setup.yml when another handover file is written', async () => {
            await writeFile(
                path.join(dir, 'dynamic-setup.yml'),
                LEGACY_SETUP_FIXTURE,
                'utf8'
            )

            await ingress.pointApiAt('http://bff:3005')

            const setup = await read('dynamic-setup.yml')
            expect(setup).toBe(
                LEGACY_SETUP_FIXTURE.replaceAll(
                    'platform-setup-svc',
                    'setup-handover-setup-svc'
                )
            )
            const parsed = parseDynamic(setup ?? '')
            expect(Object.keys(parsed.routers)).toEqual(['platform-setup'])
            expect(Object.keys(parsed.services)).toEqual([
                'setup-handover-setup-svc',
            ])
            expect(parsed.routers['platform-setup']?.service).toBe(
                'setup-handover-setup-svc'
            )
            await expectNoTempOrLockFiles()
        })
    })

    describe('document shape', () => {
        it('declares exactly one http root, which Traefik requires', async () => {
            await ingress.pointApiAt('http://bff:3005')
            const api = await read('dynamic-api.yml')
            await ingress.pointSetupAtDonePage('http://bff:3005')
            const setup = await read('dynamic-setup.yml')

            // Traefik's file provider rejects a document with two `http:` keys, so a
            // second root would take down the whole file rather than one router.
            expect(api?.match(/^http:/gm)).toHaveLength(1)
            expect(setup?.match(/^http:/gm)).toHaveLength(1)
        })

        it('emits a service for every router, so no rule dangles', async () => {
            await ingress.pointApiAt('http://bff:3005')
            const yaml = await read('dynamic-api.yml')

            // A router naming a service that does not exist is a Traefik error that
            // silently drops the route.
            expect(yaml).toContain('platform-api:')
            expect(yaml).toContain('setup-handover-api-svc:')
        })
    })
})
