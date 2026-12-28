import { Effect, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'
import {
    DockerNotFound,
    DockerUnavailable,
    type DockerEngineShape,
} from '@deployer/docker'

import { probeEntrypoint } from './entrypoint-probe'
import {
    isUsableAcmeEmail,
    makeTraefikSupervisor,
    type AcmeDnsChallengeConfig,
    type EdgeIngressPlanInput,
    type TraefikConfig,
} from './traefik-supervisor'

const entrypoints = {
    local: { name: 'local', port: 80 },
    private: { name: 'private', port: 8001 },
    public: { name: 'public', port: 8002 },
    publicTls: { name: 'public-tls', port: 8443 },
} as const

type SpecInput = {
    name: string
    mode: string
    args: string[]
    command: string[]
    mounts: unknown[]
    endpointPorts: { publishedPort: number; targetPort: number }[]
    env: string[]
    networks: { target: string; aliases: string[] }[]
    updateConfig: { order: string }
}

type Options = {
    lanes?: IngressLanes
    plan?: EdgeIngressPlanInput
    bootstrap?: Record<string, string> | null
    legacyForwarder?: boolean
    swarmActive?: boolean
    managed?: boolean
    reconcileError?: Error
    doorsFail?: boolean
    tasks?: { NodeID: string; Status: { State: string } }[]
    prefix?: string
    acmeEmail?: () => string | undefined
    acmeDns?: () => AcmeDnsChallengeConfig | null
    inspectError?: unknown
    listTasksError?: unknown
    bootstrapError?: unknown
    forwarderInspectError?: unknown
    connectError?: unknown
    selfHostname?: string
}

function setup(options: Options = {}) {
    const services = new Map<string, { ID: string; Spec: { Name: string } }>()
    const reconciled: SpecInput[] = []
    const removedServices: string[] = []
    const removedContainers: string[] = []
    const connects: string[] = []
    const doors = vi.fn(
        (_context: { lanes: IngressLanes; traefikService: string }) =>
            options.doorsFail === true
                ? Effect.fail(new Error('mesh agent is not reachable'))
                : Effect.void
    )
    const prefix = options.prefix ?? ''
    const name =
        prefix === '' ? 'deployer-traefik' : `deployer-traefik-${prefix}`

    const engine = {
        swarmCluster: {
            isActive: () => Effect.succeed(options.swarmActive ?? true),
            info: () => Effect.succeed({ NodeID: 'n1' }),
        },
        containers: {
            inspect: (id: string) => {
                if (id === 'deployer-ingress-forwarder') {
                    if (options.forwarderInspectError !== undefined)
                        return Effect.fail(options.forwarderInspectError)
                    return options.legacyForwarder === true
                        ? Effect.succeed({ Config: { Labels: {} } })
                        : Effect.fail(new DockerNotFound({ resource: id }))
                }
                if (options.bootstrapError !== undefined)
                    return Effect.fail(options.bootstrapError)
                return options.bootstrap === null ||
                    options.bootstrap === undefined
                    ? Effect.fail(new DockerNotFound({ resource: id }))
                    : Effect.succeed({ Config: { Labels: options.bootstrap } })
            },
            removeIfExists: (id: string) =>
                Effect.sync(() => {
                    removedContainers.push(id)
                }),
        },
        networks: {
            ensureOverlay: () => Effect.void,
            connectContainer: (_overlay: string, id: string) =>
                options.connectError !== undefined
                    ? Effect.fail(options.connectError)
                    : Effect.sync(() => {
                          connects.push(id)
                      }),
        },
        volumes: { ensure: () => Effect.void },
        swarmServices: {
            reconcile: (spec: SpecInput) =>
                options.reconcileError === undefined
                    ? Effect.sync(() => {
                          reconciled.push(spec)
                          services.set(spec.name, {
                              ID: `svc-${spec.name}`,
                              Spec: { Name: spec.name },
                          })
                      })
                    : Effect.fail(options.reconcileError),
            inspect: (id: string) => {
                if (options.inspectError !== undefined)
                    return Effect.fail(options.inspectError)
                const found = services.get(id)
                return found === undefined
                    ? Effect.fail(new DockerNotFound({ resource: id }))
                    : Effect.succeed(found)
            },
            listTasks: () =>
                options.listTasksError !== undefined
                    ? Effect.fail(options.listTasksError)
                    : Effect.succeed(
                          options.tasks ?? [
                              { NodeID: 'n1', Status: { State: 'running' } },
                          ]
                      ),
            remove: (id: string) =>
                Effect.sync(() => {
                    removedServices.push(id)
                    services.delete(id)
                }),
        },
    } as unknown as DockerEngineShape

    const logger = { log: vi.fn(), warn: vi.fn() }
    const config: TraefikConfig = {
        prefix: () => prefix,
        serviceName: () => name,
        image: () => 'traefik:v3',
        apiTarget: () => 'deployer-api',
        apiPort: () => 3005,
        configPath: 'internal/ingress/traefik-config',
        apiHostname: () => 'api.deployer.localhost',
        apiOrigin: () => 'http://api.deployer.localhost',
        webOrigin: () => 'http://web.deployer.localhost',
        providerToken: () => ({ header: 'X-Token', value: 'derived' }),
        acmeEmail: options.acmeEmail ?? (() => 'ops@sebille.net'),
        acmeDns: options.acmeDns,
        entrypoints,
        acmeResolver: 'letsencrypt',
        externallyManaged: () => options.managed ?? false,
        runtimeOverride: () => undefined,
        selfHostname: () => options.selfHostname,
        lanes: Effect.succeed(options.lanes ?? defaultIngressLanes()),
        edgePlan: () => options.plan ?? { publishedPorts: [], tls: 'none' },
        publishNodeDoors: doors,
        entrypointProbe: () =>
            Effect.succeed({
                reachable: true,
                host: name,
                port: 80,
                statusCode: 404,
                latencyMs: 1,
            }),
    }
    return {
        traefik: makeTraefikSupervisor({ engine, config, logger }),
        reconciled,
        removedServices,
        removedContainers,
        connects,
        doors,
        logger,
        services,
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect)
const direct = (tls: boolean): EdgeIngressPlanInput =>
    tls
        ? {
              publishedPorts: [
                  { published: 80, entrypoint: 'public' },
                  { published: 443, entrypoint: 'public-tls' },
              ],
              tls: 'acme',
          }
        : {
              publishedPorts: [{ published: 80, entrypoint: 'public' }],
              tls: 'none',
          }

describe('isUsableAcmeEmail', () => {
    it.each(['ops@sebille.net', 'a.b+c@corp.io'])('accepts %s', (email) => {
        expect(isUsableAcmeEmail(email)).toBe(true)
    })

    it.each([
        undefined,
        '',
        '   ',
        'ops',
        'ops@',
        '@x.com',
        'a b@x.com',
        'admin@example.com',
        'ops@sub.example.org',
    ])('refuses %j', (email) => {
        expect(isUsableAcmeEmail(email)).toBe(false)
    })
})

describe('traefik — the service', () => {
    it('is ONE global service aliased on the overlay, polling its routes from the API with no socket and no volume', async () => {
        const { traefik, reconciled } = setup()
        await run(traefik.spec.converge)
        const spec = reconciled[0]
        expect(spec).toMatchObject({
            name: 'deployer-traefik',
            mode: 'global',
            command: [],
            mounts: [],
        })
        expect(spec?.networks).toEqual([
            {
                target: 'deployer-platform-overlay',
                aliases: ['deployer-traefik'],
            },
        ])
        expect(spec?.args).toContain(
            '--providers.http.endpoint=http://deployer-api:3005/internal/ingress/traefik-config'
        )
        expect(spec?.args).toContain('--providers.http.headers.X-Token=derived')
        expect(
            spec?.args.some((arg) =>
                /^--providers\.(docker|swarm|file)/.test(arg)
            )
        ).toBe(false)
        expect(spec?.args).toEqual(
            expect.arrayContaining([
                '--entrypoints.local.address=:80',
                '--entrypoints.private.address=:8001',
                '--entrypoints.public.address=:8002',
            ])
        )
    })

    it('runs JSON access logs with a minimal safe header set and dropped query parameters', async () => {
        const { traefik, reconciled } = setup()
        await run(traefik.spec.converge)
        const args = reconciled[0]?.args ?? []
        expect(args).toEqual(
            expect.arrayContaining([
                '--accesslog=true',
                '--accesslog.format=json',
                '--accesslog.fields.headers.defaultmode=drop',
                '--accesslog.fields.queryparameters.defaultmode=drop',
                '--accesslog.fields.headers.names.User-Agent=keep',
                '--accesslog.fields.headers.names.X-Request-Id=keep',
                '--accesslog.fields.headers.names.X-Forwarded-For=keep',
                '--accesslog.fields.headers.names.X-Real-Ip=keep',
                '--accesslog.fields.headers.names.Content-Type=keep',
                '--accesslog.fields.headers.names.Accept=keep',
                '--accesslog.fields.headers.names.Content-Length=keep',
            ])
        )
        const captured = args.filter((arg) =>
            arg.startsWith('--accesslog.fields.headers.names.')
        )
        expect(captured).toHaveLength(7)
        for (const arg of captured) {
            expect(arg).not.toMatch(
                /authorization|cookie|set-cookie|token|api[-_]?key|secret|referer|location/i
            )
        }
    })

    it('rejects encoded separators/control characters on local, private and public entrypoints', async () => {
        const { traefik, reconciled } = setup()
        await run(traefik.spec.converge)
        const args = reconciled[0]?.args ?? []
        const encoded = args.filter((arg) =>
            arg.includes('.http.encodedcharacters.')
        )
        expect(encoded).toHaveLength(21)
        for (const name of ['local', 'private', 'public']) {
            for (const option of [
                'allowencodedslash',
                'allowencodedbackslash',
                'allowencodednullcharacter',
                'allowencodedsemicolon',
                'allowencodedpercent',
                'allowencodedquestionmark',
                'allowencodedhash',
            ]) {
                expect(args).toContain(
                    `--entrypoints.${name}.http.encodedcharacters.${option}=false`
                )
            }
        }
        expect(encoded.some((arg) => arg.endsWith('=true'))).toBe(false)
        expect(encoded.some((arg) => arg.includes('public-tls'))).toBe(false)
    })

    it('also rejects encoded characters on public-tls when ACME/public TLS is configured', async () => {
        const { traefik, reconciled } = setup({ plan: direct(true) })
        await run(traefik.spec.converge)
        const args = reconciled[0]?.args ?? []
        const encoded = args.filter((arg) =>
            arg.includes('.http.encodedcharacters.')
        )
        expect(encoded).toHaveLength(28)
        for (const option of [
            'allowencodedslash',
            'allowencodedbackslash',
            'allowencodednullcharacter',
            'allowencodedsemicolon',
            'allowencodedpercent',
            'allowencodedquestionmark',
            'allowencodedhash',
        ]) {
            expect(args).toContain(
                `--entrypoints.public-tls.http.encodedcharacters.${option}=false`
            )
        }
        expect(encoded.some((arg) => arg.endsWith('=true'))).toBe(false)
    })

    it('publishes NO host port for the local, private and tunnel lanes: the door owns the entry port', async () => {
        const { traefik, reconciled } = setup()
        await run(traefik.spec.converge)
        expect(reconciled[0]?.endpointPorts).toEqual([])
        expect(reconciled[0]?.updateConfig.order).toBe('start-first')
    })

    it('publishes only the acknowledged `direct` edge, and stops first so a host port can be released', async () => {
        const { traefik, reconciled } = setup({ plan: direct(false) })
        await run(traefik.spec.converge)
        expect(reconciled[0]?.endpointPorts).toEqual([
            expect.objectContaining({ publishedPort: 80, targetPort: 8002 }),
        ])
        expect(reconciled[0]?.updateConfig.order).toBe('stop-first')
    })

    it('adds :443, the HTTPS redirect, an ACME resolver and the ACME volume for `direct` + TLS', async () => {
        const { traefik, reconciled } = setup({ plan: direct(true) })
        await run(traefik.spec.converge)
        const spec = reconciled[0]
        expect(spec?.endpointPorts).toContainEqual(
            expect.objectContaining({ publishedPort: 443, targetPort: 8443 })
        )
        expect(spec?.args).toContain(
            '--entrypoints.public.http.redirections.entrypoint.to=public-tls'
        )
        expect(spec?.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.email=ops@sebille.net'
        )
        expect(spec?.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=public'
        )
        expect(spec?.mounts).toEqual([
            expect.objectContaining({ target: '/acme' }),
        ])
    })

    it('refuses a public TLS lane without a usable ACME email (NET-028)', async () => {
        for (const acmeEmail of [
            () => undefined,
            () => '',
            () => 'admin@example.com',
            () => 'not-an-email',
        ]) {
            const { traefik, reconciled } = setup({
                plan: direct(true),
                acmeEmail,
            })
            await expect(run(traefik.spec.converge)).rejects.toMatchObject({
                _tag: 'AcmeEmailRequired',
            })
            expect(reconciled).toHaveLength(0)
        }
    })

    it('uses DNS-01 and passes its credential env when a DNS provider is configured (NET-030)', async () => {
        const { traefik, reconciled } = setup({
            plan: direct(true),
            acmeDns: () => ({
                provider: 'cloudflare',
                env: { CF_DNS_API_TOKEN: 'token-1' },
            }),
        })
        await run(traefik.spec.converge)
        const spec = reconciled[0]
        expect(spec?.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.dnschallenge.provider=cloudflare'
        )
        expect(spec?.args).not.toContain(
            '--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=public'
        )
        expect(spec?.env).toEqual(['CF_DNS_API_TOKEN=token-1'])
    })

    it('prefixes the service name and hands the doors the right names', async () => {
        const { traefik, reconciled, doors } = setup({ prefix: 'acme' })
        await run(traefik.spec.converge)
        expect(reconciled[0]?.name).toBe('deployer-traefik-acme')
        expect(doors).toHaveBeenCalledWith(
            expect.objectContaining({ traefikService: 'deployer-traefik-acme' })
        )
    })
})

describe('traefik — convergence', () => {
    it('publishes the doors plan with the lanes in effect, every convergence', async () => {
        const lanes = {
            ...defaultIngressLanes(8080),
            private: {
                enabled: true,
                domain: 'deployer.internal',
                exposeOnLan: false,
            },
        } as IngressLanes
        const { traefik, doors } = setup({ lanes })
        await run(traefik.spec.converge)
        expect(doors).toHaveBeenCalledWith(
            expect.objectContaining({
                lanes: expect.objectContaining({ entryPort: 8080 }),
            })
        )
    })

    it('still converges when the doors cannot be published: only the doors are missing', async () => {
        const { traefik, logger } = setup({ doorsFail: true })
        await run(traefik.spec.converge)
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'Node doors not published (mesh agent is not reachable)'
            )
        )
    })

    it("removes the legacy API-owned forwarder the agent's door replaces", async () => {
        const { traefik, removedContainers, logger } = setup({
            legacyForwarder: true,
        })
        await run(traefik.spec.converge)
        expect(removedContainers).toEqual(['deployer-ingress-forwarder'])
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining(
                'Removed the legacy deployer-ingress-forwarder'
            )
        )
    })

    it('removes nothing when the forwarder is not there', async () => {
        const { traefik, removedContainers } = setup()
        await run(traefik.spec.converge)
        expect(removedContainers).toHaveLength(0)
    })

    it('fails with a deterministic EntryPortConflict, removing the service, when a `direct` port is already bound', async () => {
        const { traefik, removedServices } = setup({
            plan: direct(false),
            reconcileError: new Error(
                'failed to bind host port 0.0.0.0:80/tcp: address already in use'
            ),
        })
        await expect(run(traefik.spec.converge)).rejects.toMatchObject({
            _tag: 'EntryPortConflict',
            port: 80,
        })
        expect(removedServices).toEqual(['deployer-traefik'])
    })

    it('rethrows any other engine failure untouched', async () => {
        vi.useFakeTimers()
        try {
            const { traefik, removedServices } = setup({
                reconcileError: new Error('daemon exploded'),
            })
            const done = run(traefik.spec.converge).catch(
                (error: unknown) => error
            )
            await vi.advanceTimersByTimeAsync(120_000)
            expect(String(await done)).toContain('daemon exploded')
            expect(removedServices).toHaveLength(0)
        } finally {
            vi.useRealTimers()
        }
    })

    it('attaches this API container to the overlay when it runs in one', async () => {
        const { connects } = setup()
        const inside = makeTraefikSupervisor({
            engine: {
                swarmCluster: { isActive: () => Effect.succeed(true) },
                containers: {
                    inspect: () =>
                        Effect.fail(new DockerNotFound({ resource: 'x' })),
                    removeIfExists: () => Effect.void,
                },
                networks: {
                    ensureOverlay: () => Effect.void,
                    connectContainer: (_o: string, id: string) =>
                        Effect.sync(() => {
                            connects.push(id)
                        }),
                },
                volumes: { ensure: () => Effect.void },
                swarmServices: {
                    reconcile: () => Effect.void,
                    inspect: () => Effect.succeed({ ID: 'svc' }),
                    listTasks: () => Effect.succeed([]),
                },
            } as unknown as DockerEngineShape,
            logger: { log: vi.fn(), warn: vi.fn() },
            config: {
                ...({} as TraefikConfig),
                prefix: () => '',
                serviceName: () => 'deployer-traefik',
                image: () => 't',
                apiTarget: () => 'a',
                apiPort: () => 1,
                configPath: 'p',
                apiHostname: () => 'h',
                apiOrigin: () => 'o',
                webOrigin: () => 'w',
                providerToken: () => ({ header: 'H', value: 'v' }),
                acmeEmail: () => undefined,
                entrypoints,
                acmeResolver: 'le',
                externallyManaged: () => false,
                runtimeOverride: () => undefined,
                selfHostname: () => 'aaaaaaaaaaaa',
                lanes: Effect.succeed(defaultIngressLanes()),
                edgePlan: () => ({ publishedPorts: [], tls: 'none' }),
                publishNodeDoors: () => Effect.void,
            },
        })
        await run(inside.spec.converge)
        expect(connects).toEqual(['aaaaaaaaaaaa'])
    })

    it('is link-only when the deployment owns the ingress', async () => {
        const { traefik, reconciled } = setup({ managed: true })
        await run(traefik.spec.converge)
        expect(reconciled).toHaveLength(0)
    })

    it('warns with a sanitized cause when the managed runtime cannot attach to the overlay', async () => {
        const failure = new DockerUnavailable({
            reason: 'Failed to connect: token=abc password=hunter2',
        })
        const { traefik, logger } = setup({
            managed: true,
            selfHostname: 'aaaaaaaaaaaa',
            connectError: failure,
        })

        await run(traefik.spec.converge)

        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'Managed runtime could not attach to the platform overlay:'
            )
        )
        const warning = String(logger.warn.mock.calls[0]?.[0])
        expect(warning).not.toContain('abc')
        expect(warning).not.toContain('hunter2')
    })

    it('treats a DockerNotFound while listing tasks as no tasks and succeeds', async () => {
        const { traefik } = setup({
            listTasksError: new DockerNotFound({ resource: 'tasks' }),
        })
        await expect(run(traefik.spec.converge)).resolves.toBeUndefined()
    })

    it('propagates an engine failure while listing and verifying tasks', async () => {
        vi.useFakeTimers()
        try {
            const failure = new DockerUnavailable({ reason: 'engine down' })
            const { traefik } = setup({ listTasksError: failure })
            const done = run(traefik.spec.converge).catch(
                (error: unknown) => error
            )
            await vi.advanceTimersByTimeAsync(120_000)
            expect(await done).toMatchObject({ _tag: 'DockerUnavailable' })
        } finally {
            vi.useRealTimers()
        }
    })

    it('propagates a forwarder inspect engine failure instead of treating it as absent', async () => {
        vi.useFakeTimers()
        try {
            const failure = new DockerUnavailable({ reason: 'engine down' })
            const { traefik } = setup({ forwarderInspectError: failure })
            const done = run(traefik.spec.converge).catch(
                (error: unknown) => error
            )
            await vi.advanceTimersByTimeAsync(120_000)
            expect(await done).toMatchObject({ _tag: 'DockerUnavailable' })
        } finally {
            vi.useRealTimers()
        }
    })

    it('fails with a typed error when there is no swarm and nothing owns the ingress', async () => {
        const { traefik } = setup({ swarmActive: false })
        await expect(run(traefik.spec.converge)).rejects.toMatchObject({
            _tag: 'SupervisedResourceUnavailable',
        })
    })
})

describe('traefik — bootstrap handover', () => {
    it("defers while setup's bootstrap ingress still serves, and the background watch converges once it lets go", async () => {
        vi.useFakeTimers()
        try {
            const { traefik } = setup({
                bootstrap: { 'deployer.bootstrap': 'true' },
            })
            expect(
                await run(traefik.spec.blocker ?? Effect.succeed(null))
            ).toContain('bootstrap ingress')

            const ensure = vi.fn(() => Effect.void)
            const fiber = Effect.runFork(
                traefik.background(Effect.suspend(ensure))
            )
            await vi.advanceTimersByTimeAsync(3_100)
            expect(ensure).toHaveBeenCalledTimes(1)
            await Effect.runPromise(Fiber.interrupt(fiber))
        } finally {
            vi.useRealTimers()
        }
    })

    it('treats a container without the bootstrap label as not a handover, and never polls', async () => {
        vi.useFakeTimers()
        try {
            const { traefik } = setup({
                bootstrap: { 'deployer.platform.role': 'ingress' },
            })
            expect(
                await run(traefik.spec.blocker ?? Effect.succeed('x'))
            ).toBeNull()
            const ensure = vi.fn(() => Effect.void)
            const fiber = Effect.runFork(
                traefik.background(Effect.suspend(ensure))
            )
            await vi.advanceTimersByTimeAsync(10_000)
            expect(ensure).not.toHaveBeenCalled()
            await Effect.runPromise(Fiber.interrupt(fiber))
        } finally {
            vi.useRealTimers()
        }
    })

    it('is deferred until a swarm exists, unless the deployment owns the ingress', async () => {
        expect(
            await run(
                setup({ swarmActive: false }).traefik.spec.blocker ??
                    Effect.succeed(null)
            )
        ).toContain('deferred until an active swarm')
        expect(
            await run(
                setup({ swarmActive: false, managed: true }).traefik.spec
                    .blocker ?? Effect.succeed('x')
            )
        ).toBeNull()
    })

    it('treats a bootstrap inspect engine failure as no handover and warns once sanitized', async () => {
        const failure = new DockerUnavailable({
            reason: 'Failed to inspect bootstrap: token=abc password=hunter2',
        })
        const { traefik, logger } = setup({ bootstrapError: failure })

        expect(
            await run(
                traefik.spec.blocker ?? Effect.succeed('unexpected blocker')
            )
        ).toBeNull()
        expect(
            await run(
                traefik.spec.blocker ?? Effect.succeed('unexpected blocker')
            )
        ).toBeNull()
        expect(logger.warn).toHaveBeenCalledTimes(1)
        const warning = String(logger.warn.mock.calls[0]?.[0])
        expect(warning).toContain('bootstrap ingress probe failed:')
        expect(warning).not.toContain('abc')
        expect(warning).not.toContain('hunter2')
    })
})

describe('traefik — probe and process info', () => {
    it("is healthy when this node's task runs and its entrypoint answers", async () => {
        const { traefik } = setup()
        await run(traefik.spec.converge)
        const probe = await run(traefik.spec.probe)
        expect(probe.healthy).toBe(true)
        expect(probe.detail).toContain(
            'serving local via deployer-traefik (HTTP 404)'
        )
    })

    it("is unhealthy when this node's task is not running, or missing", async () => {
        vi.useFakeTimers()
        try {
            const idle = setup({
                tasks: [{ NodeID: 'n1', Status: { State: 'pending' } }],
            })
            // Convergence verifies a running task and retries with backoff before giving up; the service exists by then.
            const done = run(idle.traefik.spec.converge).catch(() => undefined)
            await vi.advanceTimersByTimeAsync(120_000)
            await done
            expect((await run(idle.traefik.spec.probe)).detail).toContain(
                'ingress task not running on this node (state=pending)'
            )
        } finally {
            vi.useRealTimers()
        }
        expect((await run(setup().traefik.spec.probe)).detail).toBe(
            'ingress swarm service missing on this node'
        )
    })

    it("only counts THIS node's task: another node being down is not this node's problem", async () => {
        const { traefik } = setup({
            tasks: [
                { NodeID: 'other', Status: { State: 'failed' } },
                { NodeID: 'n1', Status: { State: 'running' } },
            ],
        })
        await run(traefik.spec.converge)
        expect((await run(traefik.spec.probe)).healthy).toBe(true)
    })

    it('reports an engine failure as a task probe failure, not missing, and warns once sanitized', async () => {
        const failure = new DockerUnavailable({
            reason: 'Failed to inspect service: postgres://u:supersecret@host/db password=hunter2',
        })
        const { traefik, logger } = setup({ inspectError: failure })

        const first = await run(traefik.spec.probe)
        const second = await run(traefik.spec.probe)

        expect(first.healthy).toBe(false)
        expect(first.detail).toContain('ingress task probe failed:')
        expect(first.detail).not.toContain('missing')
        expect(first.detail).not.toContain('supersecret')
        expect(first.detail).not.toContain('hunter2')
        expect(first.payload.entrypoint).toBeNull()
        expect(second.healthy).toBe(false)
        expect(logger.warn).toHaveBeenCalledTimes(1)
        const warning = String(logger.warn.mock.calls[0]?.[0])
        expect(warning).toContain('ingress task probe failed:')
        expect(warning).not.toContain('supersecret')
        expect(warning).not.toContain('hunter2')
    })

    it('reports the lanes, the provider endpoint and the local console URL', async () => {
        const { traefik } = setup({ lanes: { ...defaultIngressLanes(8080) } })
        await run(traefik.spec.converge)
        const info = (await run(traefik.spec.processInfo)) as {
            entry: unknown
            urls: { entryUrl: string }
            config: unknown
        }
        expect(info.entry).toEqual({ port: 8080, isDefault80: false })
        expect(info.urls.entryUrl).toBe('http://web.deployer.localhost:8080')
        expect(info.config).toEqual({
            providerEndpoint:
                'http://deployer-api:3005/internal/ingress/traefik-config',
            lanes: ['local'],
        })
        expect(traefik.providerEndpoint()).toBe(
            'http://deployer-api:3005/internal/ingress/traefik-config'
        )
    })
})

describe('probeEntrypoint', () => {
    it('reports every candidate when none answers, without failing', async () => {
        const observation = await run(probeEntrypoint(['127.0.0.1'], 1, 200))
        expect(observation).toMatchObject({
            reachable: false,
            host: '127.0.0.1',
            port: 1,
            statusCode: null,
        })
    })
})
