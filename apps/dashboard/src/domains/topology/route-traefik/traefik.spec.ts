import { describe, expect, it } from 'vitest'

import { ruleFor, slugify, toTraefikConfig, toYaml } from './traefik'

import type { ProjectTopologyState } from '../core/seed'
import type {
    LoadBalancerDecl,
    MiddlewareDecl,
    RouterDecl,
    ServiceTopology,
} from '../core/types'

function service(id: string, replicas = 2): ServiceTopology {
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
        healthyReplicas: replicas,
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

function router(patch: Partial<RouterDecl> & { id: string }): RouterDecl {
    return {
        name: patch.id,
        enabled: true,
        entrypoints: ['web', 'websecure'],
        hosts: ['app.example.com'],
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

function loadBalancer(patch: Partial<LoadBalancerDecl> = {}): LoadBalancerDecl {
    return {
        id: 'lb',
        name: 'Canary',
        algorithm: 'weighted',
        targets: [
            { serviceId: 'a', portId: 'a:80', weight: 9 },
            { serviceId: 'b', portId: 'b:80', weight: 1 },
        ],
        healthCheck: null,
        sticky: { enabled: false, cookie: 'dpl_route', ttlSeconds: 3600 },
        retries: 0,
        timeoutSeconds: 0,
        circuitBreaker: { enabled: false, errorRatioPercent: 50 },
        ...patch,
    }
}

function state(
    patch: Partial<ProjectTopologyState> = {}
): ProjectTopologyState {
    return {
        projectId: 'p',
        services: [service('api'), service('a'), service('b')],
        bindings: [],
        entrypoints: [
            { id: 'web', name: 'web', port: 80, protocol: 'http', tls: false },
            {
                id: 'websecure',
                name: 'websecure',
                port: 443,
                protocol: 'https',
                tls: true,
            },
        ],
        routers: [router({ id: 'r1' })],
        middlewares: [],
        loadBalancers: [],
        network: {
            projectId: 'p',
            name: 'n',
            cidr: '10.0.0.0/24',
            dnsSuffix: 'p.internal',
            defaultStance: 'allow-project',
            mutualTls: false,
            egress: 'open',
            egressAllow: [],
            policies: [],
        },
        toolInstalls: [],
        customTools: [],
        ...patch,
    }
}

const mw = (
    id: string,
    name: string,
    kind: MiddlewareDecl['kind'],
    config: Record<string, string> = {}
): MiddlewareDecl => ({ id, name, kind, config })

describe('toYaml', () => {
    it('quotes what YAML would misread and nests blocks', () => {
        expect(
            toYaml({ a: 'true', b: 'x y', c: 5, d: [1], e: {}, f: { g: 'ok' } })
        ).toBe(
            [
                'a: "true"',
                'b: "x y"',
                'c: 5',
                'd:',
                '  - 1',
                'e: {}',
                'f:',
                '  g: ok',
                '',
            ].join('\n')
        )
    })

    it('writes arrays of objects with the dash on the first key', () => {
        expect(toYaml({ items: [{ name: 'a', weight: 1 }] })).toBe(
            ['items:', '  - name: a', '    weight: 1', ''].join('\n')
        )
    })

    it('skips undefined values', () => {
        expect(toYaml({ a: 1, b: undefined })).toBe('a: 1\n')
    })
})

describe('slugify', () => {
    it('lowercases and joins with dashes', () => {
        expect(slugify('Redirect to HTTPS!')).toBe('redirect-to-https')
        expect(slugify('***')).toBe('item')
    })
})

describe('rules', () => {
    it('joins hosts, path, methods and headers', () => {
        const rule = ruleFor(
            router({
                id: 'r',
                hosts: ['app.example.com'],
                pathPrefix: '/api',
                methods: ['get', 'POST'],
                headers: { 'X-Env': 'beta' },
            })
        )
        expect(rule).toBe(
            'Host(`app.example.com`) && PathPrefix(`/api`) && (Method(`GET`) || Method(`POST`)) && Header(`X-Env`, `beta`)'
        )
    })

    it('groups several hosts with OR', () => {
        expect(ruleFor(router({ id: 'r', hosts: ['a.test', 'b.test'] }))).toBe(
            '(Host(`a.test`) || Host(`b.test`))'
        )
    })

    it('turns a wildcard host into a regular expression', () => {
        expect(ruleFor(router({ id: 'r', hosts: ['*.example.com'] }))).toBe(
            'HostRegexp(`^[^.]+\\.example\\.com$`)'
        )
    })

    it('matches everything when the router has no condition', () => {
        expect(ruleFor(router({ id: 'r', hosts: [] }))).toBe('PathPrefix(`/`)')
    })

    it('completes dotless hosts with the suffix and leaves full hosts alone', () => {
        const rule = ruleFor(
            router({ id: 'r', hosts: ['api', 'www.other.test'] }),
            { hostSuffix: 'staging.example.com' }
        )
        expect(rule).toBe(
            '(Host(`api.staging.example.com`) || Host(`www.other.test`))'
        )
    })
})

describe('routers', () => {
    it('writes entrypoints, priority, tls and the service', () => {
        const { yaml } = toTraefikConfig(
            state({
                routers: [
                    router({
                        id: 'r1',
                        entrypoints: ['websecure'],
                        priority: 50,
                    }),
                ],
            })
        )
        expect(yaml).toContain('rule: "Host(`app.example.com`)"')
        expect(yaml).toContain('- websecure')
        expect(yaml).toContain('priority: 50')
        expect(yaml).toContain('tls: {}')
        expect(yaml).toContain('service: api-80')
        expect(yaml).toContain('url: "http://api.p.internal:80"')
    })

    it('leaves out a disabled router and says so', () => {
        const { yaml, warnings } = toTraefikConfig(
            state({ routers: [router({ id: 'r1', enabled: false })] })
        )
        expect(yaml).not.toContain('routers:')
        expect(warnings.some((warning) => warning.includes('disabled'))).toBe(
            true
        )
    })

    it('makes names unique', () => {
        const { yaml } = toTraefikConfig(
            state({
                routers: [
                    router({ id: '1', name: 'Dup' }),
                    router({ id: '2', name: 'Dup' }),
                ],
            })
        )
        expect(yaml).toContain('dup:')
        expect(yaml).toContain('dup-2:')
    })

    it('warns when the router points at something that is gone', () => {
        const { warnings } = toTraefikConfig(
            state({
                routers: [
                    router({
                        id: 'r1',
                        target: {
                            type: 'service',
                            serviceId: 'ghost',
                            portId: 'ghost:80',
                        },
                    }),
                ],
            })
        )
        expect(
            warnings.some((warning) => warning.includes('no longer exists'))
        ).toBe(true)
    })

    it('reminds that entrypoints live in the static configuration', () => {
        const { warnings } = toTraefikConfig(state())
        expect(
            warnings.some(
                (warning) =>
                    warning.includes('static configuration') &&
                    warning.includes('websecure on :443')
            )
        ).toBe(true)
    })
})

describe('middlewares', () => {
    const emit = (middleware: MiddlewareDecl) =>
        toTraefikConfig(
            state({
                middlewares: [middleware],
                routers: [router({ id: 'r1', middlewares: [middleware.id] })],
            })
        )

    it('redirects to https', () => {
        const { yaml } = emit(mw('m', 'Redirect to HTTPS', 'redirect-https'))
        expect(yaml).toContain('redirect-to-https:')
        expect(yaml).toContain('redirectScheme:')
        expect(yaml).toContain('scheme: https')
        expect(yaml).toContain('permanent: true')
        expect(yaml).toContain('- redirect-to-https')
    })

    it('strips prefixes', () => {
        const { yaml } = emit(
            mw('m', 'Strip', 'strip-prefix', { prefixes: '/api, /v1' })
        )
        expect(yaml).toContain('stripPrefix:')
        expect(yaml).toContain('- "/api"')
        expect(yaml).toContain('- "/v1"')
    })

    it('points basic auth at a users file and never writes hashes', () => {
        const { yaml, warnings } = emit(
            mw('m', 'Auth', 'basic-auth', { users: 'ana, bo' })
        )
        expect(yaml).toContain('usersFile: "/etc/traefik/auth/auth.htpasswd"')
        expect(yaml).not.toContain('$apr1$')
        expect(warnings.some((warning) => warning.includes('2 users'))).toBe(
            true
        )
    })

    it('allows address ranges', () => {
        const { yaml } = emit(
            mw('m', 'Office', 'ip-allow', { ranges: '10.0.0.0/8' })
        )
        expect(yaml).toContain('ipAllowList:')
        expect(yaml).toContain('sourceRange:')
        expect(yaml).toContain('- "10.0.0.0/8"')
    })

    it('limits the rate', () => {
        const { yaml } = emit(
            mw('m', 'Limit', 'rate-limit', { average: '100', burst: '50' })
        )
        expect(yaml).toContain('average: 100')
        expect(yaml).toContain('burst: 50')
    })

    it('sets response headers, filling in known values', () => {
        const { yaml } = emit(
            mw('m', 'Headers', 'headers', {
                set: 'Strict-Transport-Security, X-Env: beta',
            })
        )
        expect(yaml).toContain('customResponseHeaders:')
        expect(yaml).toContain(
            'Strict-Transport-Security: "max-age=31536000; includeSubDomains"'
        )
        expect(yaml).toContain('X-Env: beta')
    })

    it('compresses', () => {
        expect(emit(mw('m', 'Compress', 'compress')).yaml).toContain(
            'compress: {}'
        )
    })

    it('writes CORS as a headers middleware', () => {
        const { yaml } = emit(
            mw('m', 'CORS', 'cors', { origins: 'https://app.example.com' })
        )
        expect(yaml).toContain('accessControlAllowOriginList:')
        expect(yaml).toContain('- "https://app.example.com"')
        expect(yaml).toContain('accessControlMaxAge: 600')
    })

    it('warns about a router that lists an undefined middleware', () => {
        const { warnings } = toTraefikConfig(
            state({ routers: [router({ id: 'r1', middlewares: ['ghost'] })] })
        )
        expect(
            warnings.some((warning) => warning.includes('not defined'))
        ).toBe(true)
    })
})

describe('load balancers', () => {
    const via = (
        lb: LoadBalancerDecl,
        options?: Parameters<typeof toTraefikConfig>[1]
    ) =>
        toTraefikConfig(
            state({
                loadBalancers: [lb],
                routers: [
                    router({ id: 'r1', target: { type: 'lb', lbId: lb.id } }),
                ],
            }),
            options
        )

    it('writes a weighted service with one child per target', () => {
        const { yaml } = via(loadBalancer())
        expect(yaml).toContain('weighted:')
        expect(yaml).toContain('name: canary-a-80')
        expect(yaml).toContain('weight: 9')
        expect(yaml).toContain('name: canary-b-80')
        expect(yaml).toContain('weight: 1')
        expect(yaml).toContain('service: canary')
    })

    it('writes a plain load balancer for one target, with health check and host header', () => {
        const lb = loadBalancer({
            algorithm: 'round_robin',
            targets: [{ serviceId: 'a', portId: 'a:80', weight: 1 }],
            healthCheck: {
                path: '/health',
                intervalSeconds: 10,
                timeoutSeconds: 3,
                healthyThreshold: 1,
                unhealthyThreshold: 1,
            },
        })
        const { yaml } = via(lb)
        expect(yaml).not.toContain('weighted:')
        expect(yaml).toContain('healthCheck:')
        expect(yaml).toContain('path: "/health"')
        expect(yaml).toContain('interval: "10s"')
        expect(yaml).toContain('timeout: "3s"')
        expect(yaml).toContain('passHostHeader: true')
    })

    it('writes the sticky cookie', () => {
        const { yaml } = via(
            loadBalancer({
                sticky: {
                    enabled: true,
                    cookie: 'dpl_route',
                    ttlSeconds: 3600,
                },
            })
        )
        expect(yaml).toContain('sticky:')
        expect(yaml).toContain('name: dpl_route')
        expect(yaml).toContain('maxAge: 3600')
    })

    it('writes retries and the circuit breaker as middlewares on the router', () => {
        const { yaml } = via(
            loadBalancer({
                retries: 2,
                circuitBreaker: { enabled: true, errorRatioPercent: 50 },
            })
        )
        expect(yaml).toContain('attempts: 2')
        expect(yaml).toContain(
            'expression: "ResponseCodeRatio(500, 600, 0, 600) > 0.5"'
        )
        expect(yaml).toContain('- canary-circuit-breaker')
        expect(yaml).toContain('- canary-retry')
    })

    it('writes the timeout as a servers transport', () => {
        const { yaml } = via(loadBalancer({ timeoutSeconds: 30 }))
        expect(yaml).toContain('serversTransports:')
        expect(yaml).toContain('responseHeaderTimeout: "30s"')
        expect(yaml).toContain('serversTransport: canary-timeouts')
    })

    it('says what open-source Traefik cannot do', () => {
        for (const [algorithm, words] of [
            ['least_conn', 'least connections'],
            ['ip_hash', 'client-address hashing'],
            ['random', 'random choice'],
        ] as const) {
            const { warnings } = via(
                loadBalancer({
                    algorithm,
                    targets: [{ serviceId: 'a', portId: 'a:80', weight: 1 }],
                })
            )
            expect(
                warnings.some(
                    (warning) =>
                        warning.includes(words) &&
                        warning.includes('weighted round robin')
                )
            ).toBe(true)
        }
        const thresholds = via(
            loadBalancer({
                healthCheck: {
                    path: '/h',
                    intervalSeconds: 10,
                    timeoutSeconds: 3,
                    healthyThreshold: 2,
                    unhealthyThreshold: 3,
                },
            })
        )
        expect(
            thresholds.warnings.some((warning) =>
                warning.includes('thresholds')
            )
        ).toBe(true)
    })

    it('leaves out a target that is gone and drops the router when none is left', () => {
        const { yaml, warnings } = via(
            loadBalancer({
                targets: [
                    { serviceId: 'ghost', portId: 'ghost:80', weight: 1 },
                ],
            })
        )
        expect(yaml).not.toContain('routers:')
        expect(
            warnings.some((warning) => warning.includes('no usable target'))
        ).toBe(true)
    })
})

describe('determinism', () => {
    it('gives the same text for the same state', () => {
        const input = state({
            middlewares: [mw('m', 'Compress', 'compress')],
            loadBalancers: [loadBalancer()],
            routers: [
                router({
                    id: 'r1',
                    middlewares: ['m'],
                    target: { type: 'lb', lbId: 'lb' },
                }),
                router({ id: 'r2', hosts: ['x.test'] }),
            ],
        })
        expect(toTraefikConfig(input)).toEqual(toTraefikConfig(input))
    })

    it('writes an empty document when there is nothing to route', () => {
        expect(
            toTraefikConfig(state({ routers: [], middlewares: [] })).yaml
        ).toContain('http: {}')
    })
})
