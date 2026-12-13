import { describe, expect, it } from 'vitest'

import { generatedRoutes, traefikConfig } from './traefik'
import { ROOT_ID, type TreeState } from '../core/types'

function fixture(): TreeState {
    return {
        groups: [
            {
                id: ROOT_ID,
                parentId: null,
                slug: 'company',
                name: 'company',
                description: '',
                projectId: null,
                reserved: false,
            },
            {
                id: 'sf',
                parentId: ROOT_ID,
                slug: 'storefront',
                name: 'storefront',
                description: '',
                projectId: null,
                reserved: false,
            },
        ],
        services: [
            {
                id: 'shop',
                groupId: 'sf',
                slug: 'shop',
                name: 'shop',
                projectId: null,
            },
        ],
        settings: [
            {
                id: 's1',
                nodeId: 'sf',
                key: 'domains.domain',
                value: 'shop.example.com',
                enforced: false,
                envKind: null,
            },
        ],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [
            {
                id: 'p1',
                serviceId: 'shop',
                name: 'http',
                number: 3000,
                protocol: 'http',
                exposure: { kind: 'public' },
                confirmed: true,
            },
        ],
        bindings: [],
        policies: [],
    }
}

describe('generated routing', () => {
    it('generates a host and an internal backend from the port and the group domain', () => {
        const routes = generatedRoutes(fixture(), 'sf')
        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            host: 'shop.shop.example.com',
            internal: 'shop.storefront.company.internal',
            port: 3000,
        })
    })

    it('renders a router and a service for the public port', () => {
        const yaml = traefikConfig(fixture(), 'sf')
        expect(yaml).toContain('Host(`shop.shop.example.com`)')
        expect(yaml).toContain('http://shop.storefront.company.internal:3000')
    })
})
