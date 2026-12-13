import { describe, expect, it } from 'vitest'

import {
    composeSecondsOf,
    findReferences,
    healthFromCompose,
    interpolateComposeText,
    parseCompose,
    parseDotEnv,
    planSplit,
    primitiveOf,
    splitComponents,
    volumesFromCompose,
} from './compose'
import { parseYaml } from '../detect-match/miniyaml'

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
                readOnly: false,
                type: 'volume',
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

describe('compose interpolation', () => {
    it('resolves ${VAR:-default} and reports a variable nothing supplies', () => {
        const parsed = parseCompose(
            'services:\n  web:\n    image: ghcr.io/acme/web:${TAG:-latest}\n    environment:\n      DATABASE_URL: ${DATABASE_URL}\n      PORT: ${PORT:-3000}'
        )
        const web = parsed.services[0]!
        expect(web.image).toBe('ghcr.io/acme/web:latest')
        expect(web.environment.PORT).toBe('3000')
        expect(web.environment.DATABASE_URL).toBe('')
        expect(parsed.unresolved).toEqual([
            expect.objectContaining({
                code: 'unresolved-variable',
                variable: 'DATABASE_URL',
                expression: '${DATABASE_URL}',
                path: 'services.web.environment.DATABASE_URL',
                reason: 'not-set',
            }),
        ])
        // The unresolved value is not carried into the plan as an empty string.
        expect(
            planSplit(parsed).services[0]?.components[0]?.environment
        ).toEqual({ PORT: '3000' })
    })

    it('reads the value the caller supplies, including inside a default', () => {
        const parsed = parseCompose(
            'services:\n  web:\n    image: acme/${NAME:-web}:${TAG:-latest}\n    environment:\n      URL: ${SCHEME:-http}://${HOST:-db}:5432',
            { environment: { NAME: 'api', HOST: 'postgres' } }
        )
        expect(parsed.services[0]?.image).toBe('acme/api:latest')
        expect(parsed.services[0]?.environment.URL).toBe('http://postgres:5432')
        expect(parsed.unresolved).toEqual([])
    })

    it('treats ${VAR:?message} as required, and $$ as a literal dollar', () => {
        const parsed = parseCompose(
            'services:\n  web:\n    image: acme/web\n    environment:\n      TOKEN: ${TOKEN:?a token is required}\n      PRICE: $$5'
        )
        expect(parsed.services[0]?.environment.PRICE).toBe('$5')
        expect(parsed.unresolved[0]).toMatchObject({
            variable: 'TOKEN',
            reason: 'required',
        })
        expect(parsed.unresolved[0]?.message).toContain('a token is required')
    })

    it('reads bare $VAR, alternatives and nested defaults', () => {
        expect(
            interpolateComposeText('$A-${B:-${C:-fallback}}', {
                A: 'one',
                B: '',
            })
        ).toBe('one-fallback')
        expect(interpolateComposeText('${SET:+yes}', { SET: '1' })).toBe('yes')
        expect(interpolateComposeText('${UNSET:+yes}', {})).toBe('')
    })

    it('warns about a bind mount but keeps its mount point as a volume', () => {
        const plan = planSplit(
            parseCompose(
                'services:\n  web:\n    image: acme/web\n    volumes:\n      - ./src:/app:ro\n      - data:/data'
            )
        )
        const volumes = plan.services[0]?.components[0]?.volumes ?? []
        expect(volumes).toEqual([
            {
                source: './src',
                target: '/app',
                named: false,
                readOnly: true,
            },
            { source: 'data', target: '/data', named: true, readOnly: false },
        ])
        expect(plan.warnings.join(' ')).toContain('binds ./src into /app')
        expect(
            volumesFromCompose(volumes).map((volume) => volume.persistent)
        ).toEqual([false, true])
    })
})

describe('dotenv', () => {
    it('reads quotes, comments, export and earlier keys', () => {
        const parsed = parseDotEnv(
            [
                '# the file',
                'TAG=16',
                'IMAGE="ghcr.io/acme/web:${TAG}"',
                "LITERAL='no $expansion'",
                'export PORT=3000 # the port',
                'EMPTY',
                'not a line',
            ].join('\n')
        )
        expect(parsed.values).toEqual({
            TAG: '16',
            IMAGE: 'ghcr.io/acme/web:16',
            LITERAL: 'no $expansion',
            PORT: '3000',
            EMPTY: '',
        })
        expect(parsed.problems).toEqual([
            'Line 7 is not a KEY=value line and was ignored.',
        ])
        expect(parsed.unresolved).toEqual([])
    })

    it('reports a variable a .env value uses but does not define', () => {
        const parsed = parseDotEnv('URL=${DATABASE_URL}/app')
        expect(parsed.values.URL).toBe('/app')
        expect(parsed.unresolved[0]).toMatchObject({
            variable: 'DATABASE_URL',
            path: '.env:URL',
        })
    })
})

describe('compose runtime facts', () => {
    it('reads a health check command and its timings', () => {
        const parsed = parseCompose(
            'services:\n  db:\n    image: postgres:16\n    healthcheck:\n      test: ["CMD-SHELL", "pg_isready -U app"]\n      interval: 1m30s\n      timeout: 5s\n      retries: 5\n      start_period: 20s'
        )
        const check = parsed.services[0]?.healthcheckConfig
        expect(check).toMatchObject({
            test: 'CMD-SHELL pg_isready -U app',
            intervalSeconds: 90,
            timeoutSeconds: 5,
            retries: 5,
            startPeriodSeconds: 20,
        })
        expect(healthFromCompose(check ?? null)).toMatchObject({
            type: 'exec',
            command: 'pg_isready -U app',
            intervalSeconds: 90,
            timeoutSeconds: 5,
            failureThreshold: 5,
            startPeriodSeconds: 20,
        })
    })

    it('keeps a timeout shorter than its interval', () => {
        expect(
            healthFromCompose({
                test: 'curl -f http://localhost/',
                intervalSeconds: 3,
                timeoutSeconds: 30,
                retries: 2,
                startPeriodSeconds: 0,
                disabled: false,
            })
        ).toMatchObject({ intervalSeconds: 3, timeoutSeconds: 2 })
        expect(
            healthFromCompose({
                test: 'pg_isready',
                intervalSeconds: null,
                timeoutSeconds: null,
                retries: null,
                startPeriodSeconds: null,
                disabled: true,
            })
        ).toBeNull()
    })

    it('reads compose durations in whole seconds', () => {
        expect(composeSecondsOf('500ms')).toBe(1)
        expect(composeSecondsOf('2m')).toBe(120)
        expect(composeSecondsOf('1h')).toBe(3600)
        expect(composeSecondsOf('nonsense')).toBeNull()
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
