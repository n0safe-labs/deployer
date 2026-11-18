/**
 * `DirectEdgeProvider` + the multi-node ACME contract (NET-096, feeding NET-029).
 *
 * The provider is pure: it says which ports the ingress publishes and which A
 * records the public wildcard points at. Those two answers decide whether
 * HTTP-01 can work, and on a multi-node `direct` lane they are the whole bug:
 * the wildcard points at EVERY node while the challenge token is written by ONE
 * node's Traefik. The CA dials an address at random; only the holder answers.
 *
 * The spec pins the observable contract with a scripted ACME CA (no sockets):
 *   - the ports/A records the provider produces;
 *   - the ingress arguments that tell Traefik which challenge to run;
 *   - DNS-01 as the escape hatch from node coupling;
 *   - the stable storage path a renewal depends on;
 *   - how a failed order surfaces (never as "healthy");
 *   - the routers a verified host gets on `public-tls`.
 *
 * Live-only gap: Pebble / a real Let's Encrypt order and a real Traefik are not
 * exercised here (NET-103 owns those fixtures). The mock models the protocol
 * decisions; it cannot prove Traefik's own ACME implementation.
 */

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    defaultIngressLanes,
    type PublicLane,
} from '@deployer/contracts-entities/entities/ingress/index'
import { DockerNotFound, type DockerEngineShape } from '@deployer/docker'
import {
    makeTraefikSupervisor,
    TRAEFIK_ACME_STORAGE_PATH,
    TRAEFIK_ACME_VOLUME,
    type AcmeDnsChallengeConfig,
    type TraefikConfig,
} from '@deployer/platform-supervisors'

import { certificateStatus } from '../domain/certificates/certificate-inventory.service'
import {
    buildLaneTraefikConfig,
    LANE_ENTRYPOINTS,
    TRAEFIK_ACME_RESOLVER,
} from '../platform-ingress/services/lane-traefik-config'
import { DirectEdgeProvider } from './providers/direct.edge-provider'

import type { EdgeContext } from './edge-provider'

const DIRECT_DOMAIN = 'apps.example.com'
const DAY_MS = 24 * 60 * 60 * 1000

const directLane = (
    options: PublicLane['options'] = { tls: true }
): PublicLane => ({
    provider: 'direct',
    domain: DIRECT_DOMAIN,
    acknowledgedInboundPorts: true,
    options,
})

type TestNode = {
    readonly nodeId: string
    readonly publicAddress: string
    readonly addressKind: 'ip' | 'hostname'
}

const threeNodes: TestNode[] = [
    { nodeId: 'n1', publicAddress: '203.0.113.10', addressKind: 'ip' },
    { nodeId: 'n2', publicAddress: '203.0.113.11', addressKind: 'ip' },
    { nodeId: 'n3', publicAddress: '203.0.113.12', addressKind: 'ip' },
]

const edgeContext = (
    nodes: readonly TestNode[] = threeNodes,
    lane: PublicLane = directLane()
): EdgeContext => ({
    lane,
    ingressTarget: 'http://deployer-traefik:8002',
    nodes,
    resourceName: 'deployer-stack',
})

/** The challenge state of one node: what its own Traefik wrote for its own order. */
type Http01Node = {
    readonly publicAddress: string
    readonly tokens: readonly string[]
}

type AcmeOrder = {
    readonly hostname: string
    readonly challenge: 'http-01' | 'dns-01'
    readonly outcome: 'valid' | 'invalid'
    readonly detail: string
}

/**
 * A scripted ACME CA: the two validations this item cares about, no sockets.
 * It records what it WOULD observe so the spec can assert the platform's inputs.
 */
class MockAcme {
    readonly orders: AcmeOrder[] = []
    private readonly certificates = new Map<string, { notAfter: Date }>()

    /** HTTP-01: resolve the host once, dial ONE of its A records, expect the token there. */
    http01(input: {
        readonly hostname: string
        readonly token: string
        readonly addresses: readonly string[]
        readonly nodes: readonly Http01Node[]
        readonly answeredBy: string
    }): AcmeOrder {
        const reached = input.nodes.find(
            (node) => node.publicAddress === input.answeredBy
        )
        const routable = input.addresses.includes(input.answeredBy)
        const url = `http://${input.answeredBy}/.well-known/acme-challenge/${input.token}`
        const valid =
            reached !== undefined &&
            routable &&
            reached.tokens.includes(input.token)
        const detail =
            reached === undefined
                ? `${url} → no node at that address`
                : !routable
                  ? `${url} → not in the wildcard A set`
                  : reached.tokens.includes(input.token)
                    ? `${url} → 200`
                    : `${url} → 404 (this node holds no token)`
        return this.record({
            hostname: input.hostname,
            challenge: 'http-01',
            outcome: valid ? 'valid' : 'invalid',
            detail,
        })
    }

    /** DNS-01: one TXT value is global, so which node answers is irrelevant. */
    dns01(input: {
        readonly hostname: string
        readonly expectedTxt: string
        readonly resolvedTxt: readonly string[]
    }): AcmeOrder {
        const found = input.resolvedTxt.includes(input.expectedTxt)
        return this.record({
            hostname: input.hostname,
            challenge: 'dns-01',
            outcome: found ? 'valid' : 'invalid',
            detail: `TXT _acme-challenge.${input.hostname} → ${
                input.resolvedTxt.length === 0
                    ? '(none)'
                    : input.resolvedTxt.join(', ')
            }`,
        })
    }

    /** Traefik's renewal rule: reuse the stored cert, re-order only inside the window. */
    ensureCertificate(
        hostname: string,
        now: Date
    ): 'issued' | 'renewed' | 'cached' {
        const existing = this.certificates.get(hostname)
        if (existing === undefined) {
            this.certificates.set(hostname, {
                notAfter: new Date(now.getTime() + 90 * DAY_MS),
            })
            return 'issued'
        }
        if (existing.notAfter.getTime() - now.getTime() > 30 * DAY_MS)
            return 'cached'
        this.certificates.set(hostname, {
            notAfter: new Date(now.getTime() + 90 * DAY_MS),
        })
        return 'renewed'
    }

    notAfter(hostname: string): Date | null {
        return this.certificates.get(hostname)?.notAfter ?? null
    }

    private record(order: AcmeOrder): AcmeOrder {
        this.orders.push(order)
        return order
    }
}

/**
 * A real `DirectEdgeProvider` wired into a real `makeTraefikSupervisor`: the
 * provider decides the ports/plan, the supervisor renders the ACME arguments.
 * The engine is the minimum swarm façade convergence touches.
 */
function setupIngress(
    options: {
        readonly acmeDns?: () => AcmeDnsChallengeConfig | null
    } = {}
): {
    readonly traefik: ReturnType<typeof makeTraefikSupervisor>
    readonly reconciled: SwarmServiceSpecInput[]
} {
    const lane = directLane()
    const provider = new DirectEdgeProvider.live()
    const reconciled: SwarmServiceSpecInput[] = []
    const services = new Map<string, { ID: string; Spec: { Name: string } }>()

    const engine = {
        swarmCluster: {
            isActive: () => Effect.succeed(true),
            info: () => Effect.succeed({ NodeID: 'n1' }),
        },
        containers: {
            inspect: () =>
                Effect.fail(new DockerNotFound({ resource: 'absent' })),
            removeIfExists: () => Effect.void,
        },
        networks: {
            ensureOverlay: () => Effect.void,
            connectContainer: () => Effect.void,
        },
        volumes: { ensure: () => Effect.void },
        swarmServices: {
            reconcile: (spec: SwarmServiceSpecInput) =>
                Effect.sync(() => {
                    reconciled.push(spec)
                    services.set(spec.name, {
                        ID: `svc-${spec.name}`,
                        Spec: { Name: spec.name },
                    })
                }),
            inspect: (id: string) => {
                const found = services.get(id)
                return found === undefined
                    ? Effect.fail(new DockerNotFound({ resource: id }))
                    : Effect.succeed(found)
            },
            listTasks: () =>
                Effect.succeed([
                    { NodeID: 'n1', Status: { State: 'running' } },
                ]),
            remove: () => Effect.void,
        },
    } as unknown as DockerEngineShape

    const config: TraefikConfig = {
        prefix: () => '',
        serviceName: () => 'deployer-traefik',
        image: () => 'traefik:v3',
        apiTarget: () => 'deployer-api',
        apiPort: () => 3005,
        configPath: 'internal/ingress/traefik-config',
        apiHostname: () => 'api.deployer.localhost',
        apiOrigin: () => 'http://api.deployer.localhost',
        webOrigin: () => 'http://web.deployer.localhost',
        providerToken: () => ({ header: 'X-Token', value: 'derived' }),
        acmeEmail: () => 'ops@sebille.net',
        acmeDns: options.acmeDns,
        entrypoints: LANE_ENTRYPOINTS,
        acmeResolver: TRAEFIK_ACME_RESOLVER,
        externallyManaged: () => false,
        runtimeOverride: () => undefined,
        selfHostname: () => undefined,
        lanes: Effect.succeed({ ...defaultIngressLanes(), public: lane }),
        // The provider owns the port plan; the supervisor must publish exactly it.
        edgePlan: () => provider.ingress(lane),
        publishNodeDoors: () => Effect.void,
        entrypointProbe: () =>
            Effect.succeed({
                reachable: true,
                host: 'deployer-traefik',
                port: 80,
                statusCode: 404,
                latencyMs: 1,
            }),
    }

    return {
        traefik: makeTraefikSupervisor({
            engine,
            config,
            logger: { log: vi.fn(), warn: vi.fn() },
        }),
        reconciled,
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>) =>
    Effect.runPromise(effect)

describe('DirectEdgeProvider — multi-node HTTP-01', () => {
    it('points the wildcard at every node, so a challenge can land where the token is not', async () => {
        const provider = new DirectEdgeProvider.live()
        const records = await run(provider.dnsRecords(edgeContext()))

        expect(records).toHaveLength(1)
        expect(records[0]?.contents).toEqual([
            '203.0.113.10',
            '203.0.113.11',
            '203.0.113.12',
        ])

        const ca = new MockAcme()
        const nodes: Http01Node[] = [
            { publicAddress: '203.0.113.10', tokens: ['tok-1'] },
            { publicAddress: '203.0.113.11', tokens: [] },
            { publicAddress: '203.0.113.12', tokens: [] },
        ]
        const addresses = records[0]?.contents ?? []

        // The CA resolved the name and dialed n2; only n1 holds the token.
        const missed = ca.http01({
            hostname: `web.${DIRECT_DOMAIN}`,
            token: 'tok-1',
            addresses,
            nodes,
            answeredBy: '203.0.113.11',
        })
        expect(missed).toMatchObject({
            challenge: 'http-01',
            outcome: 'invalid',
        })
        expect(missed.detail).toContain('404')

        // The same order succeeds only when the CA happened to reach the holder.
        expect(
            ca.http01({
                hostname: `web.${DIRECT_DOMAIN}`,
                token: 'tok-1',
                addresses,
                nodes,
                answeredBy: '203.0.113.10',
            }).outcome
        ).toBe('valid')
    })

    it('is deterministic on a single-node lane: the only A record is the holder', async () => {
        const provider = new DirectEdgeProvider.live()
        const records = await run(
            provider.dnsRecords(edgeContext([threeNodes[0]!]))
        )
        const addresses = records[0]?.contents ?? []
        expect(addresses).toEqual(['203.0.113.10'])

        const order = new MockAcme().http01({
            hostname: `web.${DIRECT_DOMAIN}`,
            token: 'tok-2',
            addresses,
            nodes: [{ publicAddress: '203.0.113.10', tokens: ['tok-2'] }],
            answeredBy: '203.0.113.10',
        })
        expect(order.outcome).toBe('valid')
        expect(order.detail).toContain('200')
    })
})

describe('DirectEdgeProvider — ACME ingress arguments', () => {
    it('publishes :80/:443 and hands HTTP-01 the `public` entrypoint', async () => {
        const { traefik, reconciled } = setupIngress()
        await run(traefik.spec.converge)
        const spec = reconciled[0]!

        expect(spec.endpointPorts).toEqual([
            expect.objectContaining({
                publishedPort: 80,
                targetPort: 8002,
                publishMode: 'host',
            }),
            expect.objectContaining({
                publishedPort: 443,
                targetPort: 8443,
                publishMode: 'host',
            }),
        ])
        expect(spec.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=public'
        )
        expect(spec.args).toContain(
            `--certificatesresolvers.letsencrypt.acme.storage=${TRAEFIK_ACME_STORAGE_PATH}`
        )
        expect(spec.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.email=ops@sebille.net'
        )
        expect(spec.mounts).toEqual([
            expect.objectContaining({
                source: TRAEFIK_ACME_VOLUME,
                target: '/acme',
            }),
        ])
    })

    it('publishes HTTP only when the lane turns TLS off: no resolver, no ACME volume', async () => {
        const lane = directLane({ tls: false })
        const provider = new DirectEdgeProvider.live()
        const reconciled: SwarmServiceSpecInput[] = []
        const services = new Map<string, { ID: string }>()
        const traefik = makeTraefikSupervisor({
            engine: {
                swarmCluster: {
                    isActive: () => Effect.succeed(true),
                    info: () => Effect.succeed({ NodeID: 'n1' }),
                },
                containers: {
                    inspect: () =>
                        Effect.fail(new DockerNotFound({ resource: 'x' })),
                    removeIfExists: () => Effect.void,
                },
                networks: {
                    ensureOverlay: () => Effect.void,
                    connectContainer: () => Effect.void,
                },
                volumes: { ensure: () => Effect.void },
                swarmServices: {
                    reconcile: (spec: SwarmServiceSpecInput) =>
                        Effect.sync(() => {
                            reconciled.push(spec)
                            services.set(spec.name, { ID: 'svc' })
                        }),
                    inspect: (id: string) =>
                        services.has(id)
                            ? Effect.succeed({ ID: 'svc' })
                            : Effect.fail(new DockerNotFound({ resource: id })),
                    listTasks: () =>
                        Effect.succeed([
                            { NodeID: 'n1', Status: { State: 'running' } },
                        ]),
                    remove: () => Effect.void,
                },
            } as unknown as DockerEngineShape,
            logger: { log: vi.fn(), warn: vi.fn() },
            config: {
                ...({} as TraefikConfig),
                prefix: () => '',
                serviceName: () => 'deployer-traefik',
                image: () => 'traefik:v3',
                apiTarget: () => 'deployer-api',
                apiPort: () => 3005,
                configPath: 'p',
                apiHostname: () => 'api.deployer.localhost',
                apiOrigin: () => 'http://api.deployer.localhost',
                webOrigin: () => 'http://web.deployer.localhost',
                providerToken: () => ({ header: 'X-Token', value: 'derived' }),
                acmeEmail: () => 'ops@sebille.net',
                entrypoints: LANE_ENTRYPOINTS,
                acmeResolver: TRAEFIK_ACME_RESOLVER,
                externallyManaged: () => false,
                runtimeOverride: () => undefined,
                selfHostname: () => undefined,
                lanes: Effect.succeed({
                    ...defaultIngressLanes(),
                    public: lane,
                }),
                edgePlan: () => provider.ingress(lane),
                publishNodeDoors: () => Effect.void,
                entrypointProbe: () =>
                    Effect.succeed({
                        reachable: true,
                        host: 'deployer-traefik',
                        port: 80,
                        statusCode: 404,
                        latencyMs: 1,
                    }),
            },
        })

        await run(traefik.spec.converge)
        const spec = reconciled[0]!
        expect(spec.endpointPorts).toEqual([
            expect.objectContaining({ publishedPort: 80, targetPort: 8002 }),
        ])
        expect(
            (spec.args ?? []).some((arg) =>
                arg.includes('certificatesresolvers')
            )
        ).toBe(false)
        expect(spec.mounts).toEqual([])
    })
})

describe('DNS-01 fallback', () => {
    it('switches the ingress to dnschallenge and drops the HTTP-01 entrypoint', async () => {
        const { traefik, reconciled } = setupIngress({
            acmeDns: () => ({
                provider: 'cloudflare',
                env: { CF_DNS_API_TOKEN: 'token-1' },
            }),
        })
        await run(traefik.spec.converge)
        const spec = reconciled[0]!

        expect(spec.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.dnschallenge.provider=cloudflare'
        )
        expect(
            (spec.args ?? []).some((arg) => arg.includes('httpchallenge'))
        ).toBe(false)
        expect(spec.env).toEqual(['CF_DNS_API_TOKEN=token-1'])
    })

    it('removes the node coupling: one global TXT validates regardless of who answers', () => {
        const ca = new MockAcme()
        // The same TXT is visible from every resolver: no per-node challenge store.
        expect(
            ca.dns01({
                hostname: `web.${DIRECT_DOMAIN}`,
                expectedTxt: 'txt-1',
                resolvedTxt: ['txt-1'],
            }).outcome
        ).toBe('valid')
        expect(
            ca.dns01({
                hostname: `web.${DIRECT_DOMAIN}`,
                expectedTxt: 'txt-1',
                resolvedTxt: ['stale-value'],
            })
        ).toMatchObject({ outcome: 'invalid' })
    })

    it('surfaces a DNS-01 credential misconfiguration before the ingress starts', async () => {
        vi.useFakeTimers()
        try {
            const { traefik, reconciled } = setupIngress({
                acmeDns: () => {
                    throw new Error(
                        'DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER=cloudflare needs CF_DNS_API_TOKEN'
                    )
                },
            })
            const done = run(traefik.spec.converge).catch(
                (error: unknown) => error
            )
            await vi.advanceTimersByTimeAsync(120_000)
            expect(String(await done)).toContain('needs CF_DNS_API_TOKEN')
            expect(reconciled).toHaveLength(0)
        } finally {
            vi.useRealTimers()
        }
    })
})

describe('renewal', () => {
    it('hands Traefik the same storage path and volume on every convergence', async () => {
        const { traefik, reconciled } = setupIngress()
        await run(traefik.spec.converge)
        await run(traefik.spec.converge)
        const [first, second] = reconciled

        // A different storage path/volume per pass would discard `acme.json` and re-order on every sweep.
        expect(second?.args).toEqual(first?.args)
        expect(second?.mounts).toEqual(first?.mounts)
    })

    it('reuses the stored certificate and renews only inside the window', () => {
        const ca = new MockAcme()
        const host = `web.${DIRECT_DOMAIN}`

        expect(ca.ensureCertificate(host, new Date('2026-01-01T00:00:00Z'))).toBe(
            'issued'
        )
        // ~31 days left: still outside the 30-day renewal window, so no CA call.
        expect(ca.ensureCertificate(host, new Date('2026-03-01T00:00:00Z'))).toBe(
            'cached'
        )
        const renewedAt = new Date('2026-03-25T00:00:00Z')
        expect(ca.ensureCertificate(host, renewedAt)).toBe('renewed')
        expect(ca.notAfter(host)?.getTime()).toBe(
            renewedAt.getTime() + 90 * DAY_MS
        )
    })
})

describe('failure surfacing', () => {
    it('never reports a failed order as healthy: no certificate is `missing`, the edge stays `unknown`', async () => {
        const provider = new DirectEdgeProvider.live()
        const status = await run(provider.status(edgeContext()))

        // Addresses exist, so the edge is provisioned — but the provider cannot claim a cert.
        expect(status).toMatchObject({ provisioned: true, health: 'unknown' })
        expect(status.facts).toContainEqual({
            label: 'Certificates',
            value: "Let's Encrypt (HTTP-01)",
        })

        // The certificate plane is where a failed order becomes visible, never a fabricated valid row.
        expect(certificateStatus(null, new Date('2026-11-18T00:00:00Z'))).toBe(
            'missing'
        )
    })

    it('reports no public addresses instead of an ACME claim', async () => {
        const provider = new DirectEdgeProvider.live()
        const status = await run(provider.status(edgeContext([])))
        expect(status).toMatchObject({ provisioned: false, health: 'down' })
        expect(status.detail).toContain('No node has declared a public IP address')
    })
})

describe('route verification', () => {
    const lanes = {
        ...defaultIngressLanes(),
        private: {
            enabled: true,
            domain: 'deployer.internal',
            exposeOnLan: false,
        },
        public: directLane(),
    }
    const domains = {
        local: 'deployer.localhost',
        private: 'deployer.internal',
        public: DIRECT_DOMAIN,
    }
    const route = (visibility: 'private' | 'public') => ({
        name: 'web',
        labels: ['web'],
        publicHosts: ['app.example.com'],
        visibility,
        service: 'web',
    })
    const services = { web: 'http://10.88.0.5:3000' }

    it('puts a verified public host on public-tls with the ACME resolver', () => {
        const config = buildLaneTraefikConfig({
            lanes,
            domains,
            routes: [route('public')],
            services,
            tlsResolver: TRAEFIK_ACME_RESOLVER,
            publicAcme: true,
        })

        expect(config.http.routers['web-public']).toMatchObject({
            rule: '(Host(`web.apps.example.com`) || Host(`app.example.com`))',
            service: 'web',
            entryPoints: ['public-tls'],
            tls: { certResolver: 'letsencrypt' },
        })
    })

    it('leaves the host on plain public when the edge terminates TLS itself', () => {
        const config = buildLaneTraefikConfig({
            lanes,
            domains,
            routes: [route('public')],
            services,
            tlsResolver: TRAEFIK_ACME_RESOLVER,
            publicAcme: false,
        })

        expect(config.http.routers['web-public']).toMatchObject({
            entryPoints: ['public'],
        })
        expect(config.http.routers['web-public']?.tls).toBeUndefined()
    })

    it('never puts a private route on the public lane', () => {
        const config = buildLaneTraefikConfig({
            lanes,
            domains,
            routes: [route('private')],
            services,
            tlsResolver: TRAEFIK_ACME_RESOLVER,
            publicAcme: true,
        })

        expect(config.http.routers['web-public']).toBeUndefined()
        expect(config.http.routers['web-local']).toBeDefined()
        expect(config.http.routers['web-private']).toBeDefined()
    })
})
