import { describe, expect, it } from 'vitest'

import type {
    InternalLink,
    InternalPort,
    InternalProcess,
    InternalRole,
    InternalService,
} from '@/domains/topology/detect-match/internal'

import {
    blastRadius,
    blastSentence,
    connectionCount,
    filterServices,
    healthOf,
    lanesOf,
    linksOf,
    mainPortLabel,
    percentLabel,
    processState,
    replicasLabel,
    summary,
    usageOf,
} from './platform-model'

function proc(over: Partial<InternalProcess> = {}): InternalProcess {
    return {
        id: 'c1',
        containerName: 'c1',
        status: 'running',
        health: 'healthy',
        image: null,
        ports: [],
        cpuPercent: null,
        memoryPercent: null,
        restartCount: 0,
        startedAt: null,
        ...over,
    }
}

function svc(
    name: string,
    role: InternalRole,
    processes: InternalProcess[] = [proc()],
    ports: InternalPort[] = []
): InternalService {
    return {
        name,
        role,
        description: '',
        processes,
        ports,
        running: 0,
        healthy: 0,
    }
}

const link = (
    from: string,
    to: string,
    kind: InternalLink['kind'] = 'http'
): InternalLink => ({
    from,
    to,
    label: 'x',
    kind,
})

describe('lanesOf', () => {
    it('orders lanes edge, interface, control plane, data, mesh, tooling and omits empty ones', () => {
        const lanes = lanesOf([
            svc('global-db', 'data'),
            svc('drizzle-gateway', 'tooling'),
            svc('traefik', 'edge'),
            svc('svc-b', 'control-plane'),
            svc('svc-a', 'control-plane'),
        ])
        expect(lanes.map((lane) => lane.role)).toEqual([
            'edge',
            'control-plane',
            'data',
            'tooling',
        ])
        expect(lanes[1]?.services.map((service) => service.name)).toEqual([
            'svc-a',
            'svc-b',
        ])
        expect(lanes[1]?.label).toBe('Control plane')
    })

    it('returns no lanes for no services', () => {
        expect(lanesOf([])).toEqual([])
    })
})

describe('healthOf', () => {
    it('is unknown without processes', () => {
        expect(healthOf(svc('a', 'data', []))).toBe('unknown')
    })
    it('is healthy when every process runs and none is unhealthy', () => {
        expect(healthOf(svc('a', 'data', [proc(), proc({ id: 'c2' })]))).toBe(
            'healthy'
        )
    })
    it('is degraded when one of two is not running', () => {
        expect(
            healthOf(
                svc('a', 'data', [proc(), proc({ id: 'c2', status: 'exited' })])
            )
        ).toBe('degraded')
    })
    it('is degraded when a running process is unhealthy', () => {
        expect(
            healthOf(svc('a', 'data', [proc({ health: 'unhealthy' })]))
        ).toBe('degraded')
    })
    it('is down when nothing runs', () => {
        expect(healthOf(svc('a', 'data', [proc({ status: 'exited' })]))).toBe(
            'down'
        )
    })
})

describe('replicasLabel and processState', () => {
    it('counts running of total', () => {
        expect(
            replicasLabel(
                svc('a', 'data', [proc(), proc({ id: 'c2', status: 'exited' })])
            )
        ).toBe('1/2')
    })
    it('gives each container a tone and a word', () => {
        expect(processState(proc())).toEqual({ tone: 'live', word: 'Running' })
        expect(processState(proc({ health: 'unhealthy' }))).toEqual({
            tone: 'fault',
            word: 'Unhealthy',
        })
        expect(processState(proc({ health: 'starting' }))).toEqual({
            tone: 'motion',
            word: 'Starting',
        })
        expect(processState(proc({ status: 'exited' }))).toEqual({
            tone: 'fault',
            word: 'Exited',
        })
    })
})

describe('linksOf', () => {
    const links = [link('a', 'b'), link('c', 'b'), link('b', 'd')]
    it('splits links into out (it uses) and in (it is used by)', () => {
        const result = linksOf({ name: 'b' }, links)
        expect(result.out.map((l) => l.to)).toEqual(['d'])
        expect(result.in.map((l) => l.from)).toEqual(['a', 'c'])
    })
    it('counts distinct connected services', () => {
        expect(connectionCount({ name: 'b' }, links)).toBe(3)
        expect(connectionCount({ name: 'zzz' }, links)).toBe(0)
    })
})

describe('blastRadius', () => {
    // a uses b, b uses c, c uses a (a cycle), d uses b
    const links = [
        link('a', 'b'),
        link('b', 'c'),
        link('c', 'a'),
        link('d', 'b'),
    ]
    it('lists direct and transitive dependants, sorted, without itself', () => {
        expect(blastRadius('b', links)).toEqual(['a', 'c', 'd'])
        expect(blastRadius('c', links)).toEqual(['a', 'b', 'd'])
    })
    it('is empty when nothing depends on it', () => {
        expect(blastRadius('d', links)).toEqual([])
    })
    it('follows the chain of the platform: db, api, dashboard', () => {
        const chain = [
            link('dashboard', 'bff'),
            link('bff', 'svc'),
            link('svc', 'db'),
        ]
        expect(blastRadius('db', chain)).toEqual(['bff', 'dashboard', 'svc'])
        expect(blastRadius('dashboard', chain)).toEqual([])
    })
    it('says it in a sentence', () => {
        expect(blastSentence(0)).toBe(
            'If this goes down: no other service is affected.'
        )
        expect(blastSentence(1)).toBe(
            'If this goes down: 1 service is affected.'
        )
        expect(blastSentence(3)).toBe(
            'If this goes down: 3 services are affected.'
        )
    })
})

describe('summary', () => {
    it('counts services by health', () => {
        const result = summary([
            svc('a', 'data'),
            svc('b', 'data'),
            svc('c', 'data', [proc({ status: 'exited' })]),
            svc('d', 'data', [proc(), proc({ id: 'c2', status: 'exited' })]),
            svc('e', 'data', []),
        ])
        expect(result).toEqual({
            total: 5,
            healthy: 2,
            degraded: 1,
            down: 1,
            unknown: 1,
        })
    })
})

describe('mainPortLabel', () => {
    const port = (
        container: number,
        published: number | null
    ): InternalPort => ({
        container,
        published,
        protocol: 'tcp',
        raw: '',
    })
    it('prefers the lowest published port', () => {
        expect(
            mainPortLabel(
                svc('a', 'edge', [proc()], [port(80, 8080), port(443, 443)])
            )
        ).toBe('443')
    })
    it('says internal when nothing is published', () => {
        expect(
            mainPortLabel(svc('a', 'data', [proc()], [port(5432, null)]))
        ).toBe('5432 (internal)')
    })
    it('is null without ports', () => {
        expect(mainPortLabel(svc('a', 'data'))).toBeNull()
    })
})

describe('usageOf and percentLabel', () => {
    it('sums CPU and averages memory over the processes that report them', () => {
        const usage = usageOf(
            svc('a', 'data', [
                proc({ cpuPercent: 1.5, memoryPercent: 10 }),
                proc({ id: 'c2', cpuPercent: 2, memoryPercent: 20 }),
                proc({ id: 'c3' }),
            ])
        )
        expect(usage).toEqual({ cpu: 3.5, memory: 15 })
    })
    it('is null when nothing is reported', () => {
        expect(usageOf(svc('a', 'data'))).toEqual({ cpu: null, memory: null })
        expect(percentLabel(null)).toBe('—')
        expect(percentLabel(3.25)).toBe('3.3%')
    })
})

describe('filterServices', () => {
    const all = [
        svc('traefik', 'edge'),
        svc('global-db', 'data'),
        svc('svc-fleet', 'control-plane', [proc({ status: 'exited' })]),
    ]
    it('keeps everything with an empty filter', () => {
        expect(
            filterServices(all, { query: '', role: 'all', health: 'all' })
        ).toHaveLength(3)
    })
    it('filters by text, role and health', () => {
        expect(
            filterServices(all, {
                query: 'FLEET',
                role: 'all',
                health: 'all',
            }).map((s) => s.name)
        ).toEqual(['svc-fleet'])
        expect(
            filterServices(all, { query: '', role: 'data', health: 'all' }).map(
                (s) => s.name
            )
        ).toEqual(['global-db'])
        expect(
            filterServices(all, { query: '', role: 'all', health: 'down' }).map(
                (s) => s.name
            )
        ).toEqual(['svc-fleet'])
        expect(
            filterServices(all, {
                query: 'edge',
                role: 'all',
                health: 'all',
            }).map((s) => s.name)
        ).toEqual(['traefik'])
    })
})
