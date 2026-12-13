import { describe, expect, it } from 'vitest'

import { defaultBuild, emptySource, sourceFromImage } from '../../source/model'
import { defaultRunner } from '../../source/models/runner'

import { TOOL_CATALOG } from './catalog'
import { parseCompose, planSplit } from '../compose/compose'
import {
    buildGraph,
    columns,
    evaluatePolicy,
    exposureFindings,
    findPortConflicts,
    reachabilityMatrix,
} from './graph'
import {
    groupInternal,
    internalName,
    linksFor,
    parsePortString,
} from '../detect-match/internal'
import {
    canReach,
    connectionUrl,
    matchRunsOn,
    renderToolEnv,
    suggestEnvVar,
    targetsFor,
    toolsFor,
    validateAlias,
} from '../detect-match/match'
import { primitiveForReal, seedTopology, type RealService } from './seed'
import {
    addBinding,
    addPolicy,
    applyDetection,
    applySplitPlan,
    setComponentRunner,
    setComponentSource,
    removeComponent,
    removeLoadBalancer,
    removePort,
    removeService,
    setPlacement,
    updatePort,
} from './state'
import { PRIMITIVES, primitiveInfo } from './types'

import type { ServiceTopology } from './types'

const ROWS: RealService[] = [
    { id: 'web', name: 'web', type: 'application', port: 3000, active: true },
    { id: 'api', name: 'api', type: 'application', port: 4000, active: true },
    {
        id: 'db',
        name: 'db',
        type: 'database',
        port: 5432,
        active: true,
        image: 'postgres:16',
    },
    {
        id: 'worker',
        name: 'worker',
        type: 'application',
        port: null,
        active: true,
    },
]

const seed = () => seedTopology('p1', 'Shop', 'shop.test', ROWS)
const byId = (services: ServiceTopology[], id: string) =>
    services.find((service) => service.serviceId === id)!

describe('primitives', () => {
    it('has unique values and sane defaults', () => {
        expect(new Set(PRIMITIVES.map((entry) => entry.value)).size).toBe(
            PRIMITIVES.length
        )
        expect(primitiveInfo('database').stateful).toBe(true)
        expect(primitiveInfo('cron').defaultReplicas).toBe(0)
        expect(primitiveInfo('webapp').defaultExposure).toBe('public')
    })
})

describe('seed', () => {
    it('classifies real services by name, type and image', () => {
        expect(primitiveForReal(ROWS[0]!)).toBe('webapp')
        expect(primitiveForReal(ROWS[1]!)).toBe('api')
        expect(primitiveForReal(ROWS[2]!)).toBe('database')
        expect(primitiveForReal(ROWS[3]!)).toBe('worker')
        expect(
            primitiveForReal({
                id: 'x',
                name: 'cache',
                type: 'application',
                port: null,
                active: true,
            })
        ).toBe('cache')
        expect(
            primitiveForReal({
                id: 'x',
                name: 'nightly-cron',
                type: 'application',
                port: null,
                active: true,
            })
        ).toBe('cron')
    })

    it('builds a topology: routes for public ports, a balancer for replicated ones, bindings to data stores', () => {
        const state = seed()
        expect(state.services).toHaveLength(4)
        expect(state.routers.map((router) => router.hosts[0])).toEqual([
            'web.shop.test',
        ])
        expect(state.loadBalancers).toHaveLength(1)
        expect(state.routers[0]?.target.type).toBe('lb')
        expect(
            state.bindings
                .map((binding) => `${binding.consumerId}>${binding.providerId}`)
                .sort()
        ).toEqual(['api>db', 'web>db', 'worker>db'])
        expect(state.bindings[0]?.envVar).toBe('DATABASE_URL')
        expect(byId(state.services, 'worker').ports).toEqual([])
        expect(byId(state.services, 'db').components[0]?.placement.mode).toBe(
            'stateful'
        )
    })

    it('attaches only strong tool matches on its own', () => {
        const ids = seed()
            .toolInstalls.map((install) => install.toolId)
            .sort()
        expect(ids).toEqual(['tool-pgbouncer', 'tool-postgres-exporter'])
        expect(
            seed().toolInstalls.every(
                (install) => install.attachedBy === 'auto' && !install.enabled
            )
        ).toBe(true)
    })

    it('an inactive service has no replicas', () => {
        const state = seedTopology('p', 'x', null, [
            {
                id: 'a',
                name: 'a',
                type: 'application',
                port: 3000,
                active: false,
            },
        ])
        expect(state.services[0]).toMatchObject({
            replicas: 0,
            healthyReplicas: 0,
        })
    })
})

describe('tool matching', () => {
    const db = byId(seed().services, 'db')
    const web = byId(seed().services, 'web')

    it('says why a tool matched', () => {
        const redis = TOOL_CATALOG.find(
            (tool) => tool.id === 'tool-redis-commander'
        )!
        expect(matchRunsOn(redis.runsOn, db).matched).toBe(false)
        const pgbouncer = TOOL_CATALOG.find(
            (tool) => tool.id === 'tool-pgbouncer'
        )!
        const match = matchRunsOn(pgbouncer.runsOn, db)
        expect(match.matched).toBe(true)
        expect(match.reasons.join(' ')).toContain('postgres')
        expect(match.reasons.join(' ')).toContain('5432')
    })

    it('never matches on an empty selector', () => {
        expect(matchRunsOn({}, db).matched).toBe(false)
    })

    it('finds tools for a service and services for a tool', () => {
        expect(
            toolsFor(db, TOOL_CATALOG).map((entry) => entry.tool.id)
        ).toEqual(expect.arrayContaining(['tool-adminer', 'tool-pgbouncer']))
        const adminer = TOOL_CATALOG.find((tool) => tool.id === 'tool-adminer')!
        expect(
            targetsFor(adminer, seed().services).map(
                (entry) => entry.service.serviceId
            )
        ).toEqual(['db'])
        expect(
            toolsFor(web, TOOL_CATALOG).some(
                (entry) => entry.tool.id === 'tool-adminer'
            )
        ).toBe(false)
    })

    it('fills tool environment templates', () => {
        expect(
            renderToolEnv(
                { A: 'x:${target.host}:${target.port}' },
                { host: 'db.shop.internal', port: 5432 }
            )
        ).toEqual({ A: 'x:db.shop.internal:5432' })
    })
})

describe('reachability and exposure', () => {
    const a = { serviceId: 'a', projectId: 'p1' }
    const same = { serviceId: 'b', projectId: 'p1' }
    const other = { serviceId: 'c', projectId: 'p2' }

    it('follows exposure rules', () => {
        expect(canReach(a, a, { id: 'x', exposure: 'service' }, [])).toEqual({
            reachable: true,
            via: 'same-service',
        })
        expect(
            canReach(a, a, { id: 'x', exposure: 'process' }, []).reachable
        ).toBe(false)
        expect(canReach(a, same, { id: 'x', exposure: 'project' }, [])).toEqual(
            { reachable: true, via: 'project' }
        )
        expect(
            canReach(a, same, { id: 'x', exposure: 'service' }, []).reachable
        ).toBe(false)
        expect(
            canReach(other, a, { id: 'x', exposure: 'project' }, []).reachable
        ).toBe(false)
        expect(
            canReach(other, a, { id: 'x', exposure: 'global' }, []).reachable
        ).toBe(false)
    })

    it('lets another project in only with a grant', () => {
        const grant = {
            id: 'b1',
            consumerId: '*',
            providerId: 'a',
            providerPortId: 'x',
            alias: 'a',
            envVar: null,
            scope: 'global' as const,
            grantedProjects: ['p2'],
            createdAt: '',
        }
        expect(
            canReach(other, a, { id: 'x', exposure: 'global' }, [grant])
        ).toEqual({ reachable: true, via: 'binding' })
        expect(
            canReach(
                { serviceId: 'd', projectId: 'p3' },
                a,
                { id: 'x', exposure: 'global' },
                [grant]
            ).reachable
        ).toBe(false)
        expect(
            canReach(
                { serviceId: 'd', projectId: 'p3' },
                a,
                { id: 'x', exposure: 'global' },
                [{ ...grant, grantedProjects: ['*'] }]
            ).reachable
        ).toBe(true)
    })

    it('flags a database that is public and a public port nobody serves', () => {
        const state = seed()
        expect(
            exposureFindings(state.services, state.routers, state.loadBalancers)
        ).toEqual([])
        const db = byId(state.services, 'db')
        const exposed = updatePort(state, 'db', db.ports[0]!.id, {
            exposure: 'public',
        })
        const findings = exposureFindings(
            exposed.services,
            exposed.routers,
            exposed.loadBalancers
        )
        expect(
            findings.some(
                (finding) =>
                    finding.severity === 'danger' && finding.serviceId === 'db'
            )
        ).toBe(true)
        expect(
            findings.some(
                (finding) =>
                    finding.severity === 'warn' && finding.serviceId === 'db'
            )
        ).toBe(true)
    })

    it('finds ports published twice', () => {
        let state = seed()
        state = updatePort(
            state,
            'web',
            byId(state.services, 'web').ports[0]!.id,
            { publishedAs: 8080 }
        )
        state = updatePort(
            state,
            'api',
            byId(state.services, 'api').ports[0]!.id,
            { publishedAs: 8080 }
        )
        const conflicts = findPortConflicts(state.services)
        expect(conflicts).toHaveLength(1)
        expect(conflicts[0]).toMatchObject({
            kind: 'published-twice',
            port: 8080,
        })
    })
})

describe('network policy', () => {
    it('deny-all blocks what no binding or policy allows, and a deny always wins', () => {
        let state = seed()
        state = {
            ...state,
            network: { ...state.network, defaultStance: 'deny-all' },
        }
        const web = byId(state.services, 'web')
        const db = byId(state.services, 'db')
        const dbPort = db.ports[0]!
        expect(
            evaluatePolicy(state.network, web, db, dbPort, state.bindings)
        ).toMatchObject({ allowed: true, by: 'A binding connects them.' })
        expect(
            evaluatePolicy(
                state.network,
                db,
                web,
                web.ports[0]!,
                state.bindings
            ).allowed
        ).toBe(false)
        state = addPolicy(state, {
            name: 'db to web',
            action: 'allow',
            from: ['db'],
            to: ['web'],
            ports: [],
            enabled: true,
        })
        expect(
            evaluatePolicy(
                state.network,
                db,
                web,
                web.ports[0]!,
                state.bindings
            ).allowed
        ).toBe(true)
        state = addPolicy(state, {
            name: 'no db access',
            action: 'deny',
            from: ['*'],
            to: ['db'],
            ports: [5432],
            enabled: true,
        })
        expect(
            evaluatePolicy(state.network, web, db, dbPort, state.bindings)
        ).toMatchObject({ allowed: false, by: 'Denied by “no db access”.' })
    })

    it('a disabled policy does nothing', () => {
        let state = seed()
        state = addPolicy(state, {
            name: 'off',
            action: 'deny',
            from: ['*'],
            to: ['*'],
            ports: [],
            enabled: false,
        })
        const web = byId(state.services, 'web')
        const db = byId(state.services, 'db')
        expect(
            evaluatePolicy(state.network, web, db, db.ports[0]!, state.bindings)
                .allowed
        ).toBe(true)
    })

    it('builds the whole matrix', () => {
        const state = seed()
        const rows = reachabilityMatrix(
            state.services,
            state.network,
            state.bindings
        )
        const withPorts = state.services.reduce(
            (total, service) => total + service.ports.length,
            0
        )
        expect(rows).toHaveLength(withPorts * (state.services.length - 1))
    })
})

describe('graph', () => {
    it('contains every service, router and balancer, with consumers left of providers', () => {
        const state = seed()
        const graph = buildGraph({ ...state, toolInstalls: state.toolInstalls })
        expect(
            graph.nodes.filter((node) => node.id.startsWith('svc:'))
        ).toHaveLength(4)
        expect(graph.nodes.some((node) => node.kind === 'router')).toBe(true)
        const layer = (id: string) =>
            graph.nodes.find((node) => node.id === id)!.layer
        expect(layer('svc:db')).toBeGreaterThan(layer('svc:web'))
        expect(columns(graph)[0]?.[0]?.id).toBe('internet')
    })

    it('does not loop forever on a binding cycle', () => {
        let state = seed()
        state = addBinding(state, {
            consumerId: 'db',
            providerId: 'web',
            providerPortId: byId(state.services, 'web').ports[0]!.id,
            alias: 'web',
            envVar: null,
            scope: 'project',
            grantedProjects: [],
        })
        expect(() => buildGraph(state)).not.toThrow()
    })
})

describe('state changes', () => {
    it('removing a port also removes the bindings and routes that used it', () => {
        const state = seed()
        const dbPort = byId(state.services, 'db').ports[0]!
        const next = removePort(state, 'db', dbPort.id)
        expect(next.bindings).toHaveLength(0)
        const webPort = byId(state.services, 'web').ports[0]!
        const noWeb = removePort(state, 'web', webPort.id)
        expect(noWeb.routers).toHaveLength(0)
        expect(noWeb.loadBalancers[0]?.targets).toHaveLength(0)
    })

    it('removing a service cleans everything that pointed at it', () => {
        const next = removeService(seed(), 'db')
        expect(next.services).toHaveLength(3)
        expect(next.bindings).toHaveLength(0)
        expect(
            next.toolInstalls.every(
                (install) => !install.targets.includes('db')
            )
        ).toBe(true)
    })

    it('keeps at least one component in a service', () => {
        const state = seed()
        const only = byId(state.services, 'web').components[0]!
        expect(removeComponent(state, 'web', only.id)).toBe(state)
    })

    it('changing placement updates replicas and the processes', () => {
        const state = seed()
        const component = byId(state.services, 'web').components[0]!
        const next = setPlacement(state, 'web', component.id, {
            ...component.placement,
            replicas: 5,
        })
        expect(byId(next.services, 'web').replicas).toBe(5)
        expect(byId(next.services, 'web').processes[0]?.replicas).toBe(5)
    })

    it('removing a balancer sends its routers to the first target', () => {
        const state = seed()
        const next = removeLoadBalancer(state, state.loadBalancers[0]!.id)
        expect(next.routers[0]?.target).toMatchObject({
            type: 'service',
            serviceId: 'web',
        })
    })

    it('applying a detection keeps confirmed ports and adds suggestions', () => {
        const state = seed()
        const next = applyDetection(state, 'web', [
            {
                number: 3000,
                name: 'http',
                protocol: 'http',
                source: 'framework',
                confidence: 0.6,
            },
            {
                number: 9229,
                name: 'debug',
                protocol: 'tcp',
                source: 'listening',
                confidence: 0.97,
            },
        ])
        const ports = byId(next.services, 'web').ports
        expect(ports.map((port) => port.number).sort()).toEqual([3000, 9229])
        expect(ports.find((port) => port.number === 9229)?.confirmed).toBe(
            false
        )
        expect(ports.find((port) => port.number === 3000)?.confirmed).toBe(true)
    })

    it('applies a compose split as local services with bindings between them', () => {
        const compose = parseCompose(
            'services:\n  web:\n    image: x/web\n    ports: ["80:3000"]\n    depends_on: [db]\n  db:\n    image: postgres:16'
        )
        const next = applySplitPlan(seed(), planSplit(compose), 'stack.yml')
        const created = next.services.filter((service) =>
            service.serviceId.startsWith('local-')
        )
        expect(created.map((service) => service.name)).toEqual(['web', 'db'])
        expect(created[0]?.origin).toMatchObject({
            type: 'compose',
            ref: 'stack.yml',
        })
        expect(next.bindings.length).toBe(seed().bindings.length + 1)
        expect(created[1]?.components[0]?.placement.mode).toBe('stateful')
    })

    it('uses the ids the API returned for a split import', () => {
        const compose = parseCompose(
            'services:\n  web:\n    image: x/web\n    ports: ["80:3000"]\n    depends_on: [db]\n  db:\n    image: postgres:16'
        )
        const next = applySplitPlan(
            seed(),
            planSplit(compose),
            'stack.yml',
            undefined,
            {
                ids: new Map([
                    ['web', 'svc-web'],
                    ['db', 'svc-db'],
                ]),
                environments: ['Production'],
            }
        )
        const web = next.services.find(
            (service) => service.serviceId === 'svc-web'
        )
        expect(web?.name).toBe('web')
        expect(web?.environments).toEqual(['Production'])
        expect(web?.origin).toMatchObject({
            type: 'compose',
            ref: 'stack.yml',
        })
        expect(
            next.bindings.some(
                (binding) =>
                    binding.consumerId === 'svc-web' &&
                    binding.providerId === 'svc-db'
            )
        ).toBe(true)
        expect(
            next.routers.some((router) =>
                router.id.startsWith('svc-web:router:')
            )
        ).toBe(true)
    })

    it('wires a public compose port to a route and carries volumes and health checks', () => {
        const compose = parseCompose(
            'services:\n  web:\n    image: x/web\n    ports: ["80:3000"]\n    volumes:\n      - data:/app\n    healthcheck:\n      test: ["CMD-SHELL", "curl -f http://localhost:3000/"]\n  data:\n    image: postgres:16'
        )
        const next = applySplitPlan(seed(), planSplit(compose), 'stack.yml')
        const created = next.services.filter((service) =>
            service.serviceId.startsWith('local-')
        )
        const web = created.find((service) => service.name === 'web')
        expect(web?.components[0]?.runner).toMatchObject({
            command: '',
            health: { type: 'exec', command: 'curl -f http://localhost:3000/' },
            volumes: [{ mountPath: '/app', sizeGiB: 1, persistent: true }],
        })
        expect(
            next.routers
                .filter((router) => router.id.startsWith(web?.serviceId ?? ''))
                .map((router) => router.hosts[0])
        ).toEqual(['web.shop.example.test'])
        // The database publishes nothing: it gets no route.
        const data = created.find((service) => service.name === 'data')
        expect(
            next.routers.some((router) =>
                router.id.startsWith(data?.serviceId ?? 'missing')
            )
        ).toBe(false)
    })
})

describe('names and references', () => {
    it('validates aliases', () => {
        expect(validateAlias('redis')).toBeNull()
        expect(validateAlias('db.shop.internal')).toBeNull()
        expect(validateAlias('Redis')).not.toBeNull()
        expect(validateAlias('')).not.toBeNull()
        expect(validateAlias('1abc')).not.toBeNull()
    })

    it('suggests the variable an app expects', () => {
        expect(
            suggestEnvVar(
                { name: 'db', kind: 'database' },
                { name: 'postgres' }
            )
        ).toBe('DATABASE_URL')
        expect(
            suggestEnvVar(
                { name: 'cache', kind: 'database' },
                { name: 'redis' }
            )
        ).toBe('REDIS_URL')
        expect(
            suggestEnvVar({ name: 'my-svc', kind: 'app' }, { name: 'http' })
        ).toBe('MY_SVC_URL')
        expect(
            connectionUrl('db.shop.internal', {
                number: 5432,
                protocol: 'tcp',
                name: 'postgres',
            })
        ).toBe('postgres://db.shop.internal:5432')
    })
})

describe('internal project', () => {
    it('cleans container names', () => {
        expect(internalName('compose-svc-fleet-dev')).toBe('svc-fleet')
        expect(internalName('/compose-traefik')).toBe('traefik')
        expect(internalName('deployer-node-agent')).toBe('node-agent')
        expect(internalName('compose-bff-v2-dev')).toBe('bff-v2')
        expect(internalName('compose-global-db')).toBe('global-db')
    })

    it('parses engine port strings', () => {
        expect(parsePortString('0.0.0.0:3007->3007/tcp')).toMatchObject({
            container: 3007,
            published: 3007,
            protocol: 'tcp',
        })
        expect(parsePortString(':::5432->5432/tcp')).toMatchObject({
            container: 5432,
            published: 5432,
        })
        expect(parsePortString('3007/tcp')).toMatchObject({
            container: 3007,
            published: null,
        })
        expect(parsePortString('53/udp')).toMatchObject({ protocol: 'udp' })
        expect(parsePortString('nonsense')).toBeNull()
    })

    it('groups platform containers into services and ignores customer ones', () => {
        const base = {
            status: 'running',
            health: 'healthy',
            image: 'x',
            cpuPercent: 1,
            memoryPercent: 2,
            restartCount: 0,
            startedAt: null,
        }
        const services = groupInternal([
            {
                ...base,
                id: '1',
                name: 'compose-svc-fleet-dev',
                managed: false,
                ports: ['0.0.0.0:3104->3104/tcp'],
            },
            {
                ...base,
                id: '2',
                name: 'compose-global-db',
                managed: false,
                ports: ['5432/tcp'],
            },
            {
                ...base,
                id: '3',
                name: 'customer-app-1',
                managed: true,
                ports: [],
            },
            {
                ...base,
                id: '4',
                name: 'compose-svc-fleet-dev',
                managed: false,
                status: 'exited',
                health: 'none',
                ports: [],
            },
        ])
        expect(services.map((service) => service.name).sort()).toEqual([
            'global-db',
            'svc-fleet',
        ])
        const fleet = services.find((service) => service.name === 'svc-fleet')!
        expect(fleet.processes).toHaveLength(2)
        expect(fleet).toMatchObject({
            running: 1,
            healthy: 1,
            role: 'control-plane',
        })
        expect(
            services.find((service) => service.name === 'global-db')?.role
        ).toBe('data')
        expect(
            linksFor(services).map((link) => `${link.from}>${link.to}`)
        ).toEqual(['svc-fleet>global-db'])
    })
})

describe('a compose import records where each component comes from', () => {
    it('gives an image service a registry source and no build, and a build context a code source with a builder', () => {
        const parsed = parseCompose(
            'services:\n  db:\n    image: postgres:16\n  web:\n    build: ./web\n'
        )
        const plan = planSplit(parsed, { type: 'single', name: 'shop' })
        const state = applySplitPlan(
            seedTopology('p', 'Shop', 'shop.test', [], []),
            plan,
            'compose.yml'
        )
        const service = state.services.find((entry) => entry.name === 'shop')
        const db = service?.components.find(
            (entry) => entry.composeService === 'db'
        )
        const web = service?.components.find(
            (entry) => entry.composeService === 'web'
        )
        expect(db?.source).toMatchObject({
            provider: 'docker-hub',
            location: 'postgres',
            ref: '16',
        })
        expect(db?.build ?? null).toBeNull()
        expect(web?.source).toMatchObject({
            provider: 'github',
            rootDirectory: expect.stringContaining('web'),
        })
        expect(web?.build).toMatchObject({ builder: 'dockerfile' })
    })
})

describe('moving a component to another source', () => {
    it('follows the source: a registry image drops the build, a repository brings one back', () => {
        const base = seed()
        const first = base.services[0]
        const component = first?.components[0]
        if (first === undefined || component === undefined)
            throw new Error('seed has no service')
        const toImage = setComponentSource(
            base,
            first.serviceId,
            component.id,
            sourceFromImage('ghcr.io/acme/web:3'),
            defaultBuild()
        )
        const moved = toImage.services.find(
            (entry) => entry.serviceId === first.serviceId
        )
        expect(moved?.components[0]).toMatchObject({
            image: 'ghcr.io/acme/web:3',
            build: null,
            source: { provider: 'ghcr' },
        })
        expect(moved?.origin).toEqual({
            type: 'image',
            ref: 'ghcr.io/acme/web:3',
        })
        expect(moved?.image).toBe('ghcr.io/acme/web:3')

        const back = setComponentSource(
            toImage,
            first.serviceId,
            component.id,
            { ...emptySource('gitlab'), location: 'acme/web' },
            defaultBuild()
        )
        const again = back.services.find(
            (entry) => entry.serviceId === first.serviceId
        )
        expect(again?.components[0]).toMatchObject({
            image: null,
            source: { provider: 'gitlab' },
            build: { builder: 'auto' },
        })
        expect(again?.origin).toEqual({ type: 'git', ref: 'acme/web' })
    })

    it('leaves the service origin alone when a later component moves', () => {
        const compose = parseCompose(
            'services:\n  web:\n    image: x/web\n  db:\n    image: postgres:16'
        )
        const state = applySplitPlan(
            seed(),
            planSplit(compose, { type: 'single', name: 'shop' }),
            'c.yml'
        )
        const shop = state.services.find((entry) => entry.name === 'shop')
        const second = shop?.components[1]
        if (shop === undefined || second === undefined)
            throw new Error('no composite')
        const next = setComponentSource(
            state,
            shop.serviceId,
            second.id,
            sourceFromImage('quay.io/acme/db:1'),
            defaultBuild()
        )
        const after = next.services.find(
            (entry) => entry.serviceId === shop.serviceId
        )
        expect(after?.origin).toEqual(shop.origin)
        expect(after?.components[1]?.source).toMatchObject({ provider: 'quay' })
    })
})

describe('changing how a component runs', () => {
    it('stores the runner and moves the process command with it', () => {
        const base = seed()
        const web = base.services[0]
        const component = web?.components[0]
        if (web === undefined || component === undefined)
            throw new Error('seed has no service')
        const runner = {
            ...defaultRunner({
                processType: 'web',
                stateful: false,
                scalesToZero: false,
                staticSite: false,
                healthPath: '/',
            }),
            kind: 'daemon' as const,
            command: 'node agent.js',
        }
        const next = setComponentRunner(
            base,
            web.serviceId,
            component.id,
            runner
        )
        const changed = next.services.find(
            (entry) => entry.serviceId === web.serviceId
        )
        expect(changed?.components[0]?.runner).toMatchObject({
            kind: 'daemon',
            command: 'node agent.js',
        })
        expect(
            changed?.processes.find(
                (process) => process.componentId === component.id
            )?.command
        ).toBe('node agent.js')
        const cleared = setComponentRunner(next, web.serviceId, component.id, {
            ...runner,
            command: '',
        })
        expect(
            cleared.services.find((entry) => entry.serviceId === web.serviceId)
                ?.processes[0]?.command
        ).toBeNull()
    })
})
