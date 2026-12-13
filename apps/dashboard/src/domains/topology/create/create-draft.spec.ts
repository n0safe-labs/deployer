import { describe, expect, it } from 'vitest'

import { emptySource, type SourceConnection } from '../../source/model'

import { addCreatedService } from './create'
import {
    draftProblems,
    freshName,
    newDraft,
    proposeLinks,
    specFromDrafts,
    stackProblems,
    type ComponentDraft,
} from './create-draft'
import { describeSchedule, initialPorts } from '../core/primitive-profile'
import { seedTopology } from '../core/seed'

const ENVIRONMENTS = [
    { id: 'prod', name: 'Production', slug: 'production', kind: 'stable' },
]
const ACCOUNTS: SourceConnection[] = [
    {
        id: 'gh',
        kind: 'github',
        name: 'acme',
        detail: 'GitHub app',
        active: true,
    },
]
const state = () => seedTopology('p', 'Shop', 'shop.test', [], ENVIRONMENTS)
const shared = {
    projectId: 'p',
    name: 'shop',
    scope: 'project' as const,
    environments: ['prod'],
    dependencies: [],
    baseDomain: 'shop.test',
}

function web(): ComponentDraft {
    const draft = newDraft('webapp', 'web', true)
    return {
        ...draft,
        source: {
            ...emptySource('github'),
            connectionId: 'gh',
            location: 'acme/shop',
        },
    }
}

describe('what each primitive starts with', () => {
    it('gives a database a published image, a volume-shaped placement and no builder', () => {
        const draft = newDraft('database', 'db', false)
        expect(draft.source).toMatchObject({
            provider: 'docker-hub',
            location: 'postgres',
            ref: '16-alpine',
        })
        expect(draft).toMatchObject({
            placement: 'stateful',
            rollout: 'recreate',
            preset: 'postgres',
        })
        expect(draft.ports).toEqual([
            expect.objectContaining({ number: 5432, exposure: 'project' }),
        ])
    })

    it('gives a web app a git source, a public port and a health path', () => {
        const draft = newDraft('webapp', 'web', false)
        expect(draft.source.provider).toBe('github')
        expect(draft.ports[0]).toMatchObject({
            number: 3000,
            exposure: 'public',
        })
        expect(draft.runner.health).toMatchObject({ type: 'http', path: '/' })
        expect(draft.runner.kind).toBe('service')
    })

    it('gives a scheduled task no ports, no copies and a schedule', () => {
        const draft = newDraft('cron', 'nightly', false)
        expect(draft.ports).toEqual([])
        expect(draft.replicas).toBe('0')
        expect(draft.config.schedule).toBe('0 3 * * *')
        expect(draft.runner).toMatchObject({
            kind: 'schedule',
            restart: 'never',
        })
        expect(draft.runner.health.type).toBe('none')
    })

    it('keeps a data store inside the service when it is part of a stack', () => {
        expect(initialPorts('database', 'postgres', true)[0]?.exposure).toBe(
            'service'
        )
        expect(initialPorts('webapp', null, true)[0]?.exposure).toBe('public')
        expect(
            initialPorts('queue', 'rabbitmq', true).map((port) => port.exposure)
        ).toEqual(['service', 'service'])
        expect(
            initialPorts('queue', 'rabbitmq', false).map(
                (port) => port.exposure
            )
        ).toEqual(['project', 'project'])
    })

    it('names a second component of the same kind without a clash', () => {
        expect(freshName('database', [])).toBe('db')
        expect(freshName('database', ['db'])).toBe('db-2')
        expect(freshName('database', ['db', 'db-2'])).toBe('db-3')
    })
})

describe('checking a component', () => {
    it('asks a scheduled task for its command and a valid schedule', () => {
        const draft = newDraft('cron', 'nightly', false)
        const problems = draftProblems(
            {
                ...draft,
                source: {
                    ...emptySource('github'),
                    connectionId: 'gh',
                    location: 'acme/shop',
                },
                config: { ...draft.config, schedule: '0 3 *' },
            },
            ACCOUNTS
        )
        expect(problems.join(' ')).toMatch(/command it runs/)
        expect(problems.join(' ')).toMatch(/five fields/)
    })

    it('does not ask a database for a repository', () => {
        expect(
            draftProblems(newDraft('database', 'db', false), ACCOUNTS)
        ).toEqual([])
    })

    it('does not ask an image for a build', () => {
        const draft = {
            ...newDraft('database', 'db', false),
            build: {
                ...newDraft('webapp', 'x', false).build,
                builder: 'dockerfile' as const,
                dockerfilePath: '',
            },
        }
        expect(draftProblems(draft, ACCOUNTS)).toEqual([])
    })

    it('catches a duplicated port and a stateful component with no copy', () => {
        const draft = newDraft('database', 'db', false)
        const twice = draftProblems(
            { ...draft, ports: [...draft.ports, ...draft.ports] },
            ACCOUNTS
        )
        expect(twice.join(' ')).toMatch(/same number/)
        expect(
            draftProblems({ ...draft, replicas: '0' }, ACCOUNTS).join(' ')
        ).toMatch(/at least one copy/)
    })

    it('rejects two components with the same name', () => {
        expect(
            stackProblems(
                [newDraft('webapp', 'web', true), newDraft('api', 'web', true)],
                []
            ).join(' ')
        ).toMatch(/Two components are called/)
    })
})

describe('schedules in words', () => {
    it('reads the common ones', () => {
        expect(describeSchedule('0 3 * * *')).toEqual({
            ok: true,
            text: 'Every day at 03:00',
        })
        expect(describeSchedule('*/15 * * * *')).toEqual({
            ok: true,
            text: 'Every 15 minutes',
        })
        expect(describeSchedule('0 4 * * 1')).toEqual({
            ok: true,
            text: 'Every Monday at 04:00',
        })
        expect(describeSchedule('0 5 1 * *')).toEqual({
            ok: true,
            text: 'On day 1 of each month at 05:00',
        })
    })

    it('rejects a schedule with the wrong shape or an impossible value', () => {
        expect(describeSchedule('0 3 *').ok).toBe(false)
        expect(describeSchedule('61 3 * * *').ok).toBe(false)
        expect(describeSchedule('0 25 * * *').ok).toBe(false)
    })
})

describe('a stack becomes one composite service', () => {
    it('proposes the database link and nothing else for an app and its database', () => {
        const links = proposeLinks([web(), newDraft('database', 'db', true)])
        expect(links).toEqual([
            expect.objectContaining({
                from: 'web',
                to: 'db',
                envVar: 'DATABASE_URL',
                enabled: true,
            }),
        ])
    })

    it('writes both components, the link, and a public route for the web port only', () => {
        const drafts = [web(), newDraft('database', 'db', true)]
        const spec = specFromDrafts(drafts, proposeLinks(drafts), shared)
        const next = addCreatedService(state(), { ...spec, serviceId: 'shop' })
        const service = next.services.find(
            (entry) => entry.serviceId === 'shop'
        )

        expect(service?.components.map((component) => component.name)).toEqual([
            'web',
            'db',
        ])
        expect(
            service?.components.map((component) => component.primitive)
        ).toEqual(['webapp', 'database'])
        expect(service?.components[0]?.source).toMatchObject({
            provider: 'github',
            location: 'acme/shop',
        })
        // Both components keep their runner, the first one included.
        expect(service?.components[0]?.runner).toMatchObject({
            kind: 'service',
            health: { type: 'http', path: '/' },
        })
        expect(service?.components[1]?.runner).toMatchObject({
            kind: 'service',
            health: { type: 'none' },
        })
        expect(service?.components[1]?.source).toMatchObject({
            provider: 'docker-hub',
            location: 'postgres',
        })
        expect(service?.components[1]?.build ?? null).toBeNull()
        expect(
            service?.ports.map((port) => [port.number, port.exposure])
        ).toEqual([
            [3000, 'public'],
            [5432, 'service'],
        ])
        expect(service?.componentLinks).toEqual([
            expect.objectContaining({
                fromComponentId: 'shop:main',
                toComponentId: 'shop:db',
                alias: 'db',
                envVar: 'DATABASE_URL',
                toPortId: 'shop:port:1:5432',
            }),
        ])
        expect(
            next.routers.filter((router) => router.id.startsWith('shop:'))
        ).toHaveLength(1)
        expect(
            next.loadBalancers.filter((lb) => lb.id.startsWith('shop:'))
        ).toHaveLength(1)
    })

    it('keeps one component for a plain single service', () => {
        const spec = specFromDrafts([web()], [], shared)
        const service = addCreatedService(state(), {
            ...spec,
            serviceId: 'solo',
        }).services.find((entry) => entry.serviceId === 'solo')
        expect(service?.components).toHaveLength(1)
        expect(service?.componentLinks).toBeUndefined()
        expect(service?.origin).toEqual({ type: 'git', ref: 'acme/shop' })
    })

    it('uses an image origin when the first component comes from a registry', () => {
        const spec = specFromDrafts(
            [newDraft('database', 'db', false)],
            [],
            shared
        )
        expect(spec.origin).toEqual({
            type: 'image',
            ref: 'postgres:16-alpine',
        })
        expect(spec.image).toBe('postgres:16-alpine')
    })
})
