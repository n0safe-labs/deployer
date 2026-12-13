import { describe, expect, it } from 'vitest'

import {
    candidatesFor,
    cidrContains,
    hostMatches,
    isValidCidr,
    parseRequestUrl,
    pathMatches,
    pickCandidate,
    traceRequest,
    type RoutingContext,
} from './route'

import type {
    Entrypoint,
    LoadBalancerDecl,
    MiddlewareDecl,
    RouterDecl,
    ServiceTopology,
    TraceRequest,
} from '../core/types'

function service(
    id: string,
    replicas: number,
    healthy = replicas
): ServiceTopology {
    return {
        serviceId: id,
        projectId: 'p',
        name: id,
        kind: 'app',
        scope: 'project',
        origin: { type: 'manual' },
        image: null,
        labels: {},
        replicas,
        healthyReplicas: healthy,
        components: [],
        processes: [],
        ports: [
            {
                id: `${id}:80`,
                name: 'http',
                number: 80,
                protocol: 'http',
                exposure: 'public',
                publishedAs: null,
                processId: 'x',
                source: 'declared',
                confidence: 1,
                confirmed: true,
            },
        ],
        environments: ['prod'],
        internalName: `${id}.p.internal`,
    }
}

const ENTRYPOINTS: Entrypoint[] = [
    { id: 'web', name: 'web', port: 80, protocol: 'http', tls: false },
    {
        id: 'websecure',
        name: 'websecure',
        port: 443,
        protocol: 'https',
        tls: true,
    },
]

function router(patch: Partial<RouterDecl> & { id: string }): RouterDecl {
    return {
        name: patch.id,
        enabled: true,
        entrypoints: ['web', 'websecure'],
        hosts: [],
        pathPrefix: null,
        methods: [],
        headers: {},
        middlewares: [],
        target: { type: 'service', serviceId: 'api', portId: 'api:80' },
        priority: null,
        tls: true,
        ...patch,
    }
}

function context(overrides: Partial<RoutingContext> = {}): RoutingContext {
    return {
        entrypoints: ENTRYPOINTS,
        routers: [router({ id: 'r1', hosts: ['app.example.com'] })],
        middlewares: [],
        loadBalancers: [],
        services: [service('api', 2)],
        ...overrides,
    }
}

const request = (
    url: string,
    extra: Partial<TraceRequest> = {}
): TraceRequest => ({
    url,
    method: 'GET',
    headers: {},
    clientIp: '203.0.113.7',
    ...extra,
})

describe('parseRequestUrl', () => {
    it('defaults the port and scheme', () => {
        expect(parseRequestUrl('app.example.com/x?y=1')).toEqual({
            scheme: 'https',
            host: 'app.example.com',
            port: 443,
            path: '/x?y=1',
        })
        expect(parseRequestUrl('http://a.test:8080/')).toMatchObject({
            scheme: 'http',
            port: 8080,
        })
    })

    it('rejects other schemes', () => {
        expect(parseRequestUrl('ftp://a.test')).toBeNull()
    })
})

describe('matching helpers', () => {
    it('matches wildcard hosts and path prefixes', () => {
        expect(hostMatches('*.example.com', 'a.example.com')).toBe(true)
        expect(hostMatches('app.example.com', 'APP.example.com')).toBe(true)
        expect(pathMatches('/api', '/api')).toBe(true)
        expect(pathMatches('/api', '/api/users?x=1')).toBe(true)
        expect(pathMatches('/api', '/apix')).toBe(false)
        expect(pathMatches(null, '/anything')).toBe(true)
    })

    it('does CIDR containment', () => {
        expect(cidrContains('10.0.0.0/8', '10.20.30.40')).toBe(true)
        expect(cidrContains('10.0.0.0/8', '11.0.0.1')).toBe(false)
        expect(cidrContains('203.0.113.7', '203.0.113.7')).toBe(true)
        expect(cidrContains('0.0.0.0/0', '1.2.3.4')).toBe(true)
        expect(cidrContains('bad', '1.2.3.4')).toBe(false)
        expect(isValidCidr('10.0.0.0/33')).toBe(false)
    })
})

describe('traceRequest', () => {
    it('serves a matching request and names the replica', () => {
        const trace = traceRequest(
            request('https://app.example.com/'),
            context()
        )
        expect(trace.outcome.status).toBe(200)
        expect(trace.hops.map((hop) => hop.kind)).toEqual([
            'client',
            'dns',
            'entrypoint',
            'tls',
            'router',
            'service',
            'replica',
        ])
    })

    it('answers 404 when no router matches and says which were considered', () => {
        const trace = traceRequest(
            request('https://other.example.com/'),
            context()
        )
        expect(trace.outcome.status).toBe(404)
        expect(trace.considered[0]).toMatchObject({ matched: false })
        expect(trace.considered[0]?.reason).toContain('other.example.com')
    })

    it('answers 502 when nothing listens on the port', () => {
        const trace = traceRequest(
            request('https://app.example.com:9443/'),
            context({ entrypoints: [ENTRYPOINTS[0]!] })
        )
        expect(trace.outcome.status).toBe(502)
    })

    it('answers 503 when every replica is down', () => {
        const trace = traceRequest(
            request('https://app.example.com/'),
            context({ services: [service('api', 2, 0)] })
        )
        expect(trace.outcome.status).toBe(503)
    })

    it('prefers the more specific router, and an explicit priority over specificity', () => {
        const routers = [
            router({
                id: 'wide',
                hosts: ['*.example.com'],
                target: { type: 'service', serviceId: 'a', portId: 'a:80' },
            }),
            router({
                id: 'exact',
                hosts: ['app.example.com'],
                target: { type: 'service', serviceId: 'b', portId: 'b:80' },
            }),
        ]
        const services = [service('a', 1), service('b', 1)]
        const bySpecificity = traceRequest(
            request('https://app.example.com/'),
            context({ routers, services })
        )
        expect(
            bySpecificity.hops.find((hop) => hop.kind === 'service')?.label
        ).toBe('b')
        const byPriority = traceRequest(
            request('https://app.example.com/'),
            context({
                routers: [{ ...routers[0]!, priority: 100 }, routers[1]!],
                services,
            })
        )
        expect(
            byPriority.hops.find((hop) => hop.kind === 'service')?.label
        ).toBe('a')
    })

    it('redirects http to https at the middleware and stops', () => {
        const middlewares: MiddlewareDecl[] = [
            { id: 'mw', name: 'Redirect', kind: 'redirect-https', config: {} },
        ]
        const trace = traceRequest(
            request('http://app.example.com/x'),
            context({
                middlewares,
                routers: [
                    router({
                        id: 'r1',
                        hosts: ['app.example.com'],
                        middlewares: ['mw'],
                    }),
                ],
            })
        )
        expect(trace.outcome.status).toBe(308)
        expect(trace.hops.at(-1)?.kind).toBe('middleware')
    })

    it('demands credentials for basic auth and blocks addresses outside an allow list', () => {
        const middlewares: MiddlewareDecl[] = [
            { id: 'auth', name: 'Auth', kind: 'basic-auth', config: {} },
            {
                id: 'ip',
                name: 'Office only',
                kind: 'ip-allow',
                config: { ranges: '10.0.0.0/8' },
            },
        ]
        const ctx = context({
            middlewares,
            routers: [
                router({
                    id: 'r1',
                    hosts: ['app.example.com'],
                    middlewares: ['auth'],
                }),
            ],
        })
        expect(
            traceRequest(request('https://app.example.com/'), ctx).outcome
                .status
        ).toBe(401)
        expect(
            traceRequest(
                request('https://app.example.com/', {
                    headers: { Authorization: 'Basic x' },
                }),
                ctx
            ).outcome.status
        ).toBe(200)
        const locked = context({
            middlewares,
            routers: [
                router({
                    id: 'r1',
                    hosts: ['app.example.com'],
                    middlewares: ['ip'],
                }),
            ],
        })
        expect(
            traceRequest(request('https://app.example.com/'), locked).outcome
                .status
        ).toBe(403)
        expect(
            traceRequest(
                request('https://app.example.com/', { clientIp: '10.1.2.3' }),
                locked
            ).outcome.status
        ).toBe(200)
    })

    it('strips a prefix before the service sees the path', () => {
        const middlewares: MiddlewareDecl[] = [
            {
                id: 'strip',
                name: 'Strip',
                kind: 'strip-prefix',
                config: { prefixes: '/api' },
            },
        ]
        const trace = traceRequest(
            request('https://app.example.com/api/users'),
            context({
                middlewares,
                routers: [
                    router({
                        id: 'r1',
                        hosts: ['app.example.com'],
                        pathPrefix: '/api',
                        middlewares: ['strip'],
                    }),
                ],
            })
        )
        expect(trace.hops.at(-1)?.detail).toContain('/users')
    })
})

describe('load balancing', () => {
    const lb: LoadBalancerDecl = {
        id: 'lb',
        name: 'LB',
        algorithm: 'round_robin',
        targets: [{ serviceId: 'api', portId: 'api:80', weight: 1 }],
        healthCheck: null,
        sticky: { enabled: false, cookie: 'c', ttlSeconds: 60 },
        retries: 0,
        timeoutSeconds: 30,
        circuitBreaker: { enabled: false, errorRatioPercent: 50 },
    }
    const via = (
        loadBalancer: LoadBalancerDecl,
        sequence: number,
        extra: Partial<TraceRequest> = {}
    ) =>
        traceRequest(
            request('https://app.example.com/', extra),
            context({
                loadBalancers: [loadBalancer],
                routers: [
                    router({
                        id: 'r1',
                        hosts: ['app.example.com'],
                        target: { type: 'lb', lbId: 'lb' },
                    }),
                ],
                services: [service('api', 3)],
            }),
            { sequence }
        )
    const replicaOf = (trace: ReturnType<typeof via>) =>
        trace.hops.find((hop) => hop.kind === 'replica')?.label

    it('round robin walks the replicas in turn', () => {
        expect([0, 1, 2, 3].map((n) => replicaOf(via(lb, n)))).toEqual([
            'api.p.internal #1',
            'api.p.internal #2',
            'api.p.internal #3',
            'api.p.internal #1',
        ])
    })

    it('ip hash always sends one client to the same replica', () => {
        const ipHash = { ...lb, algorithm: 'ip_hash' as const }
        const picks = new Set(
            [0, 1, 2, 3, 4].map((n) => replicaOf(via(ipHash, n)))
        )
        expect(picks.size).toBe(1)
    })

    it('a sticky cookie pins the client regardless of the algorithm', () => {
        const sticky = {
            ...lb,
            sticky: { enabled: true, cookie: 'c', ttlSeconds: 60 },
        }
        const picks = new Set(
            [0, 1, 2, 3].map((n) =>
                replicaOf(via(sticky, n, { stickyCookie: 'abc' }))
            )
        )
        expect(picks.size).toBe(1)
    })

    it('skips targets that are down and reports 503 when none is left', () => {
        const down = traceRequest(
            request('https://app.example.com/'),
            context({
                loadBalancers: [lb],
                routers: [
                    router({
                        id: 'r1',
                        hosts: ['app.example.com'],
                        target: { type: 'lb', lbId: 'lb' },
                    }),
                ],
                services: [service('api', 2, 0)],
            })
        )
        expect(down.outcome.status).toBe(503)
    })

    it('weighted choice favours the heavier target over many requests', () => {
        const services = [service('a', 1), service('b', 1)]
        const { candidates } = candidatesFor(
            [
                { serviceId: 'a', portId: 'a:80', weight: 9 },
                { serviceId: 'b', portId: 'b:80', weight: 1 },
            ],
            services
        )
        let a = 0
        for (let n = 0; n < 200; n += 1) {
            if (
                pickCandidate(
                    'weighted',
                    candidates,
                    { clientIp: `10.0.0.${String(n)}` },
                    { sequence: n }
                )?.serviceId === 'a'
            )
                a += 1
        }
        expect(a).toBeGreaterThan(140)
        expect(a).toBeLessThan(200)
    })

    it('least connections prefers the idle replica', () => {
        const { candidates } = candidatesFor(
            [{ serviceId: 'api', portId: 'api:80', weight: 1 }],
            [service('api', 3)]
        )
        const picked = pickCandidate(
            'least_conn',
            candidates,
            { clientIp: 'x' },
            { connections: { 'api#0': 5, 'api#1': 0, 'api#2': 9 } }
        )
        expect(picked?.key).toBe('api#1')
    })
})
