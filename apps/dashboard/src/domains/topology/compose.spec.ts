import { describe, expect, it } from 'vitest'

import {
    findReferences,
    parseCompose,
    planSplit,
    primitiveOf,
    splitComponents,
} from './compose'
import { parseYaml } from './miniyaml'

const COMPOSE = `
# a typical stack
services:
  web:
    build: ./web
    ports:
      - "80:3000"
    environment:
      DATABASE_URL: postgres://db:5432/app
      REDIS_URL: redis://cache:6379
    depends_on:
      - db
      - cache
  worker:
    build: ./web
    command: ["node", "worker.js"]
    environment:
      - DATABASE_URL=postgres://db:5432/app
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:16
    volumes:
      - pgdata:/var/lib/postgresql/data
  cache:
    image: redis:7
    ports: ["6379:6379"]
  debug:
    image: busybox
    profiles: ["debug"]
volumes:
  pgdata:
`

describe('parseYaml', () => {
    it('reads maps, lists, scalars and flow collections', () => {
        const result = parseYaml(
            'a: 1\nb: "two"\nc:\n  - x\n  - y: 3\n    z: true\nd: [1, 2, three]\ne: {k: v}\nf: ~'
        )
        expect(result).toEqual({
            ok: true,
            value: {
                a: 1,
                b: 'two',
                c: ['x', { y: 3, z: true }],
                d: [1, 2, 'three'],
                e: { k: 'v' },
                f: null,
            },
        })
    })

    it('reads a block scalar and ignores comments', () => {
        const result = parseYaml(
            'cmd: |\n  line one\n  line two # kept? no, comment\nnext: ok # trailing'
        )
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect((result.value as Record<string, unknown>).next).toBe('ok')
            expect(
                String((result.value as Record<string, unknown>).cmd)
            ).toContain('line one')
        }
    })

    it('accepts a list at the same indent as its key', () => {
        const result = parseYaml('ports:\n- 80\n- 443')
        expect(result).toEqual({ ok: true, value: { ports: [80, 443] } })
    })

    it('says why it cannot read anchors, with the line', () => {
        const result = parseYaml('a: &x 1\nb: *x')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('Anchors')
    })
})

describe('parseCompose', () => {
    const parsed = parseCompose(COMPOSE)

    it('reads services with ports, dependencies and environment', () => {
        expect(parsed.errors).toEqual([])
        expect(parsed.services.map((service) => service.name)).toEqual([
            'web',
            'worker',
            'db',
            'cache',
            'debug',
        ])
        const web = parsed.services.find((service) => service.name === 'web')
        expect(web?.ports).toEqual([
            { container: 3000, published: 80, protocol: 'http' },
        ])
        expect(web?.dependsOn).toEqual(['db', 'cache'])
        expect(web?.environment.DATABASE_URL).toBe('postgres://db:5432/app')
        const worker = parsed.services.find(
            (service) => service.name === 'worker'
        )
        expect(worker?.dependsOn).toEqual(['db'])
        expect(worker?.command).toBe('node worker.js')
        expect(worker?.environment.DATABASE_URL).toBe('postgres://db:5432/app')
    })

    it('tells named volumes from bind mounts', () => {
        const db = parsed.services.find((service) => service.name === 'db')
        expect(db?.volumes).toEqual([
            {
                source: 'pgdata',
                target: '/var/lib/postgresql/data',
                named: true,
            },
        ])
        expect(parsed.namedVolumes).toEqual(['pgdata'])
    })

    it('reports a dependency that is not defined', () => {
        const bad = parseCompose(
            'services:\n  a:\n    image: x\n    depends_on: [ghost]'
        )
        expect(bad.errors[0]).toContain('ghost')
    })

    it('reports a file with no services', () => {
        expect(parseCompose('version: "3"').errors[0]).toContain('services')
    })
})

describe('primitiveOf', () => {
    const byName = Object.fromEntries(
        parseCompose(COMPOSE).services.map((service) => [service.name, service])
    )
    it('classifies each service', () => {
        expect(primitiveOf(byName.db!)).toBe('database')
        expect(primitiveOf(byName.cache!)).toBe('cache')
        expect(primitiveOf(byName.worker!)).toBe('worker')
        expect(primitiveOf(byName.web!)).toBe('webapp')
    })
})

describe('findReferences', () => {
    it('finds services mentioned in the environment', () => {
        const parsed = parseCompose(COMPOSE)
        const web = parsed.services.find((service) => service.name === 'web')!
        const refs = findReferences(web, parsed.services)
        expect(refs).toEqual(
            expect.arrayContaining([
                { target: 'db', envVar: 'DATABASE_URL', port: 5432 },
                { target: 'cache', envVar: 'REDIS_URL', port: 6379 },
            ])
        )
    })

    it('does not mistake a longer name for a shorter one', () => {
        const parsed = parseCompose(
            'services:\n  a:\n    image: x\n    environment:\n      U: http://db-admin:80\n  db:\n    image: postgres\n  db-admin:\n    image: adminer'
        )
        const refs = findReferences(parsed.services[0]!, parsed.services)
        expect(refs.map((ref) => ref.target)).toEqual(['db-admin'])
    })
})

describe('planSplit', () => {
    const parsed = parseCompose(COMPOSE)

    it('splits every compose service into its own service by default, leaving out profiled ones', () => {
        const plan = planSplit(parsed)
        expect(plan.services.map((service) => service.name)).toEqual([
            'web',
            'worker',
            'db',
            'cache',
        ])
        expect(plan.warnings.join(' ')).toContain('debug')
    })

    it('opens the web port to the internet and keeps data stores inside the project', () => {
        const plan = planSplit(parsed)
        const web = plan.services.find((service) => service.name === 'web')!
            .components[0]!
        expect(web.ports[0]).toMatchObject({
            number: 3000,
            exposure: 'public',
            publishedAs: 80,
        })
        const cache = plan.services.find((service) => service.name === 'cache')!
            .components[0]!
        expect(cache.ports[0]).toMatchObject({
            number: 6379,
            exposure: 'project',
        })
        expect(cache.ports[0]?.why).toContain('not the internet')
    })

    it('turns depends_on and environment references into bindings, once each', () => {
        const plan = planSplit(parsed)
        const pairs = plan.bindings
            .map((binding) => `${binding.consumer}>${binding.provider}`)
            .sort()
        expect(pairs).toEqual(['web>cache', 'web>db', 'worker>db'])
        expect(
            plan.bindings.find(
                (binding) =>
                    binding.consumer === 'web' && binding.provider === 'db'
            )?.envVar
        ).toBe('DATABASE_URL')
    })

    it('groups compose services into one composite service', () => {
        const plan = planSplit(parsed, {
            type: 'group',
            groups: { web: 'shop', worker: 'shop', db: 'data', cache: 'data' },
        })
        expect(
            plan.services.map((service) => [
                service.name,
                service.components.length,
            ])
        ).toEqual([
            ['shop', 2],
            ['data', 2],
        ])
        // A binding inside one composite service is not a binding to another service.
        expect(
            plan.bindings.every(
                (binding) => binding.consumer !== binding.provider
            )
        ).toBe(true)
        expect(
            plan.bindings
                .map((binding) => `${binding.consumer}>${binding.provider}`)
                .sort()
        ).toEqual(['shop>data'])
    })

    it('keeps the whole file as one service when asked', () => {
        const plan = planSplit(parsed, { type: 'single', name: 'stack' })
        expect(plan.services).toHaveLength(1)
        expect(plan.services[0]?.components).toHaveLength(4)
        expect(plan.bindings).toEqual([])
    })

    it('warns when a web service declares no port, and suggests one', () => {
        const plan = planSplit(
            parseCompose(
                'services:\n  site:\n    image: node:22\n    environment:\n      PORT: "4100"'
            )
        )
        expect(plan.services[0]?.components[0]?.ports[0]).toMatchObject({
            number: 4100,
        })
        expect(plan.warnings.join(' ')).toContain('declares no port')
    })
})

describe('splitComponents', () => {
    const broker = planSplit(
        parseCompose(
            'services:\n  mq:\n    image: rabbitmq:3\n    ports:\n      - "5672:5672"\n      - "15672:15672"'
        )
    ).services[0]!.components[0]!

    it('splits a service into one component per port', () => {
        const parts = splitComponents(broker, 'port')
        expect(parts.map((part) => part.name)).toEqual([
            'mq-amqp',
            'mq-management',
        ])
        expect(parts.every((part) => part.ports.length === 1)).toBe(true)
    })

    it('splits by process and keeps ports on the first only', () => {
        const base = planSplit(
            parseCompose(
                'services:\n  app:\n    image: x/app\n    ports: ["3000:3000"]'
            )
        ).services[0]!.components[0]!
        const parts = splitComponents(base, {
            processes: [
                { name: 'web', command: 'serve' },
                { name: 'worker', command: 'work' },
                { name: 'clock', command: 'cron' },
            ],
        })
        expect(parts.map((part) => part.primitive)).toEqual([
            'webapp',
            'worker',
            'cron',
        ])
        expect(parts[0]?.ports).toHaveLength(1)
        expect(parts[1]?.ports).toHaveLength(0)
    })

    it('returns the component unchanged when there is nothing to split', () => {
        const single = { ...broker, ports: broker.ports.slice(0, 1) }
        expect(splitComponents(single, 'port')).toEqual([single])
    })
})
