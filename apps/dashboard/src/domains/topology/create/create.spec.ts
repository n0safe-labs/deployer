import { describe, expect, it } from 'vitest'

import {
    addCreatedService,
    serviceFromSpec,
    type CreatedServiceSpec,
} from './create'
import { placementFor, seedService, seedTopology } from '../core/seed'

const ENVIRONMENTS = [
    { id: 'prod', name: 'Production', slug: 'production', kind: 'stable' },
    { id: 'stg', name: 'Staging', slug: 'staging', kind: 'stable' },
    { id: 'prev', name: 'pr-1', slug: 'pr-1', kind: 'preview' },
]

const DB = { id: 'db', name: 'db', type: 'database', port: 5432, active: true }

function baseState() {
    return seedTopology('p', 'Shop', 'shop.test', [DB], ENVIRONMENTS)
}

function spec(patch: Partial<CreatedServiceSpec> = {}): CreatedServiceSpec {
    return {
        serviceId: 'api',
        projectId: 'p',
        name: 'api',
        primitive: 'api',
        scope: 'project',
        origin: { type: 'git', ref: 'https://github.com/acme/api' },
        image: null,
        environments: ['prod', 'stg'],
        replicas: 2,
        placement: 'replicated',
        rollout: 'rolling',
        ports: [
            {
                number: 3000,
                name: 'http',
                protocol: 'http',
                exposure: 'public',
                publishedAs: null,
            },
        ],
        dependencies: [
            {
                providerId: 'db',
                providerPortId: null,
                alias: 'db',
                envVar: 'DATABASE_URL',
            },
        ],
        baseDomain: 'shop.test',
        ...patch,
    }
}

describe('placementFor', () => {
    it('puts an active service in production and staging, and skips preview rows', () => {
        expect(placementFor({ active: true }, ENVIRONMENTS)).toEqual([
            'prod',
            'stg',
        ])
    })

    it('keeps an inactive service in production only', () => {
        expect(placementFor({ active: false }, ENVIRONMENTS)).toEqual(['prod'])
    })

    it('prefers an explicit placement over the rule', () => {
        expect(
            placementFor(
                { active: true, environmentIds: ['stg'] },
                ENVIRONMENTS
            )
        ).toEqual(['stg'])
    })

    it('seeds the topology with the placement, not with a drawing rule', () => {
        const seeded = seedService('p', 'shop', DB, ENVIRONMENTS)
        expect(seeded.environments).toEqual(['prod', 'stg'])
    })
})

describe('creating a service from the form', () => {
    it('writes the service, its placement, ports, binding and public route in one step', () => {
        const state = baseState()
        const db = state.services[0]
        const next = addCreatedService(state, spec())
        const api = next.services.find((service) => service.serviceId === 'api')

        expect(api).toMatchObject({
            name: 'api',
            kind: 'app',
            scope: 'project',
            environments: ['prod', 'stg'],
            replicas: 2,
            internalName: 'api.shop.internal',
            origin: { type: 'git', ref: 'https://github.com/acme/api' },
        })
        expect(api?.components[0]?.placement).toMatchObject({
            mode: 'replicated',
            replicas: 2,
            minAvailable: 1,
        })
        expect(api?.components[0]?.rollout.strategy).toBe('rolling')
        expect(api?.ports).toEqual([
            expect.objectContaining({
                number: 3000,
                name: 'http',
                protocol: 'http',
                exposure: 'public',
                source: 'declared',
                confirmed: true,
            }),
        ])

        const binding = next.bindings.find(
            (entry) => entry.consumerId === 'api'
        )
        expect(binding).toMatchObject({
            providerId: 'db',
            providerPortId: db?.ports[0]?.id,
            alias: 'db',
            envVar: 'DATABASE_URL',
        })

        // Two replicas behind one public port: a router to a balancer, named after the base domain.
        const router = next.routers.find((entry) =>
            entry.name.startsWith('api ')
        )
        expect(router).toMatchObject({ hosts: ['api.shop.test'], tls: true })
        const lb = next.loadBalancers.find((entry) =>
            entry.name.startsWith('api ')
        )
        expect(lb).toBeDefined()
        expect(router?.target).toEqual({ type: 'lb', lbId: lb?.id })
    })

    it('does not add a router for a project-only port, or a balancer for one replica', () => {
        const state = baseState()
        const next = addCreatedService(
            state,
            spec({
                replicas: 1,
                ports: [
                    {
                        number: 3000,
                        name: 'http',
                        protocol: 'http',
                        exposure: 'project',
                        publishedAs: null,
                    },
                ],
            })
        )
        expect(
            next.routers.some((entry) => entry.name.startsWith('api '))
        ).toBe(false)
        expect(
            next.loadBalancers.some((entry) => entry.name.startsWith('api '))
        ).toBe(false)
    })

    it('keeps a stateful primitive stateful and does not silently attach a missing dependency', () => {
        const state = baseState()
        const next = addCreatedService(
            state,
            spec({
                primitive: 'database',
                serviceId: 'cache',
                name: 'cache',
                image: 'redis:7-alpine',
                origin: { type: 'image', ref: 'redis:7-alpine' },
                placement: 'stateful',
                ports: [
                    {
                        number: 6379,
                        name: 'redis',
                        protocol: 'tcp',
                        exposure: 'project',
                        publishedAs: null,
                    },
                ],
                dependencies: [
                    {
                        providerId: 'gone',
                        providerPortId: null,
                        alias: 'gone',
                        envVar: null,
                    },
                ],
            })
        )
        const cache = next.services.find(
            (service) => service.serviceId === 'cache'
        )
        expect(cache?.components[0]?.placement.mode).toBe('stateful')
        expect(cache?.kind).toBe('database')
        expect(
            next.bindings.some((entry) => entry.consumerId === 'cache')
        ).toBe(false)
    })

    it('is idempotent for the same service id', () => {
        const state = baseState()
        const once = addCreatedService(state, spec())
        expect(addCreatedService(once, spec())).toBe(once)
    })

    it('builds the same service from the spec, so the store and a spec agree', () => {
        const state = baseState()
        const service = serviceFromSpec(
            state,
            spec({ environments: ['prod', 'prod', 'stg'] })
        )
        expect(service.environments).toEqual(['prod', 'stg'])
        expect(service.ports).toHaveLength(1)
    })
})
