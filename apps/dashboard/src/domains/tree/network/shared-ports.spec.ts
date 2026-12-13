import { describe, expect, it } from 'vitest'

import {
    matchesSharedQuery,
    sharedPortRows,
    sortSharedPorts,
} from './shared-ports'
import { ROOT_ID, type ServicePort, type TreeState } from '../core/types'

function fixture(): TreeState {
    const group = (id: string, parentId: string | null, slug: string) => ({
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
    })
    const port = (
        id: string,
        serviceId: string,
        exposure: ServicePort['exposure'],
        number: number,
        confirmed = true
    ): ServicePort => ({
        id,
        serviceId,
        name: `port-${id}`,
        number,
        protocol: 'tcp',
        exposure,
        confirmed,
    })

    return {
        groups: [
            group(ROOT_ID, null, 'northwind'),
            group('sf', ROOT_ID, 'storefront'),
            group('ops', ROOT_ID, 'ops'),
        ],
        services: [
            {
                id: 'shop',
                groupId: 'sf',
                slug: 'shop',
                name: 'shop',
                projectId: null,
            },
            {
                id: 'db',
                groupId: 'sf',
                slug: 'db',
                name: 'db',
                projectId: null,
            },
            {
                id: 'tool',
                groupId: 'ops',
                slug: 'tool',
                name: 'tool',
                projectId: null,
            },
        ],
        settings: [],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [
            port('p-group', 'db', { kind: 'group' }, 5432),
            port(
                'p-ancestor',
                'db',
                { kind: 'ancestor', groupId: ROOT_ID },
                5433,
                false
            ),
            port('p-public', 'shop', { kind: 'public' }, 8080),
            port('p-service', 'shop', { kind: 'service' }, 3000),
            port('p-process', 'shop', { kind: 'process' }, 3001),
            port('p-missing', 'gone', { kind: 'group' }, 9999),
        ],
        bindings: [
            {
                id: 'b1',
                consumerId: 'shop',
                providerPortId: 'p-group',
                alias: 'db',
                envVar: 'DATABASE_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
            {
                id: 'b2',
                consumerId: 'tool',
                providerPortId: 'p-ancestor',
                alias: 'database',
                envVar: 'DB_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
            {
                id: 'b3',
                consumerId: 'tool',
                providerPortId: 'p-public',
                alias: 'shop',
                envVar: null,
                consumerEnvId: null,
                providerEnvId: null,
            },
            {
                id: 'b4',
                consumerId: 'shop',
                providerPortId: 'p-service',
                alias: 'internal',
                envVar: 'INTERNAL_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
            {
                id: 'b5',
                consumerId: 'shop',
                providerPortId: 'p-ancestor',
                alias: 'db2',
                envVar: 'DB2_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
        ],
        policies: [],
    }
}

describe('shared port inventory', () => {
    it('keeps only ports that reach beyond their service', () => {
        expect(sharedPortRows(fixture()).map((row) => row.id)).toEqual([
            'p-group',
            'p-ancestor',
            'p-public',
        ])
    })

    it('names the owner group and the ancestor group a port reaches', () => {
        const rows = sharedPortRows(fixture())
        expect(rows[0]?.ownerGroup?.path).toBe('northwind/storefront')
        expect(rows[1]?.exposure).toBe('ancestor')
        expect(rows[1]?.exposureGroup?.path).toBe('northwind')
        expect(rows[0]?.confirmed).toBe(true)
        expect(rows[1]?.confirmed).toBe(false)
    })

    it('lists only the bindings that point at the port', () => {
        const rows = sharedPortRows(fixture())
        expect(rows[0]?.consumers).toEqual([
            {
                id: 'b1',
                serviceId: 'shop',
                serviceName: 'shop',
                alias: 'db',
                envVar: 'DATABASE_URL',
                consumerEnvName: null,
                providerEnvName: null,
            },
        ])
        expect(
            rows[2]?.consumers.map((consumer) => consumer.serviceName)
        ).toEqual(['tool'])
    })
})

describe('shared port search and sort', () => {
    it('searches the service, its owner group and its consumers', () => {
        const rows = sharedPortRows(fixture())
        expect(matchesSharedQuery(rows[0]!, 'storefront')).toBe(true)
        expect(matchesSharedQuery(rows[1]!, 'db_url')).toBe(true)
        expect(matchesSharedQuery(rows[2]!, 'tool')).toBe(true)
        expect(matchesSharedQuery(rows[0]!, 'nothing-here')).toBe(false)
    })

    it('sorts by exposure, port number and consumers', () => {
        const rows = sharedPortRows(fixture())
        expect(
            sortSharedPorts(rows, { id: 'exposure', direction: 'asc' }).map(
                (row) => row.id
            )
        ).toEqual(['p-group', 'p-ancestor', 'p-public'])
        expect(
            sortSharedPorts(rows, { id: 'port', direction: 'desc' }).map(
                (row) => row.number
            )
        ).toEqual([8080, 5433, 5432])
        expect(
            sortSharedPorts(rows, { id: 'consumers', direction: 'desc' })[0]?.id
        ).toBe('p-ancestor')
    })
})
