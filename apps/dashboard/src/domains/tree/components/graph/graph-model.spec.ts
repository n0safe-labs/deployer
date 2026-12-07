import { describe, expect, it } from 'vitest'

import type { InfraEdge, InfraGraph, InfraNode } from '@/domains/infra/types'

import {
    baseExpansion,
    buildLinks,
    DEFAULT_GRAPH_VIEW,
    envKindsPresent,
    filtersFor,
    parseStoredView,
    previewHighlight,
    previewNodeIds,
    serialiseView,
    serviceNodes,
} from './graph-model'

/**
 * A small company, drawn by hand:
 *
 *   co (organization)
 *   ├─ co/sf (the group under test)
 *   │   ├─ shop   (service)  instances: shop@staging, shop@production (with component web)
 *   │   └─ db     (database) instance: db@production
 *   └─ co/ops
 *       └─ billing (service, outside the group)
 *
 *   e1  shop -> db           binds  DATABASE_URL · group
 *   e2  billing -> db        binds  BILLING_DB · group      crosses groups
 *   e3  shop -> billing      binds  INVOICES · public       crosses groups
 *   e4  shop@staging -> db@production  binds  DB · group    crosses environments
 */

const ORG = 'tgroup:co'
const SF = 'tgroup:co/sf'
const OPS = 'tgroup:co/ops'
const SHOP = 'treesvc:co/sf/shop'
const DB = 'treesvc:co/sf/db'
const BILLING = 'treesvc:co/ops/billing'
const SHOP_STG = 'treeinst:co/sf/shop@staging'
const SHOP_PROD = 'treeinst:co/sf/shop@production'
const DB_PROD = 'treeinst:co/sf/db@production'
const WEB = 'treecomp:co/sf/shop@production:web'

function node(
    partial: Pick<InfraNode, 'id' | 'kind' | 'label' | 'parentId'> &
        Partial<InfraNode>
): InfraNode {
    return {
        sublabel: '',
        scope: 'project',
        status: 'live',
        projectId: null,
        environmentId: null,
        envKind: null,
        previewId: null,
        href: null,
        meta: {},
        ...partial,
    }
}

function edge(
    id: string,
    from: string,
    to: string,
    label: string,
    flags: Partial<
        Pick<InfraEdge, 'crossEnv' | 'crossProject' | 'external'>
    > = {}
): InfraEdge {
    return {
        id,
        from,
        to,
        kind: 'binds',
        label,
        crossEnv: false,
        crossProject: false,
        external: false,
        ...flags,
    }
}

function company(): InfraGraph {
    return {
        nodes: [
            node({
                id: ORG,
                kind: 'organization',
                label: 'co',
                parentId: null,
            }),
            node({ id: SF, kind: 'group', label: 'sf', parentId: ORG }),
            node({ id: OPS, kind: 'group', label: 'ops', parentId: ORG }),
            node({
                id: SHOP,
                kind: 'service',
                label: 'shop',
                parentId: SF,
                href: '/services/shop',
            }),
            node({
                id: DB,
                kind: 'database',
                label: 'db',
                parentId: SF,
                href: '/services/db',
            }),
            node({
                id: BILLING,
                kind: 'service',
                label: 'billing',
                parentId: OPS,
                href: '/services/billing',
            }),
            node({
                id: SHOP_STG,
                kind: 'instance',
                label: 'staging',
                parentId: SHOP,
                envKind: 'staging',
            }),
            node({
                id: SHOP_PROD,
                kind: 'instance',
                label: 'production',
                parentId: SHOP,
                envKind: 'production',
            }),
            node({
                id: DB_PROD,
                kind: 'instance',
                label: 'production',
                parentId: DB,
                envKind: 'production',
            }),
            node({
                id: WEB,
                kind: 'service',
                label: 'web',
                parentId: SHOP_PROD,
                envKind: 'production',
            }),
        ],
        edges: [
            edge('e1', SHOP, DB, 'DATABASE_URL · group'),
            edge('e2', BILLING, DB, 'BILLING_DB · group', {
                crossProject: true,
            }),
            edge('e3', SHOP, BILLING, 'INVOICES · public', {
                crossProject: true,
            }),
            edge('e4', SHOP_STG, DB_PROD, 'DB · group', { crossEnv: true }),
        ],
        events: [],
    }
}

const ALL_ENVS = ['production', 'staging', 'development', 'custom'] as const

describe('what the group holds', () => {
    it('lists the environment kinds of its instances, in the usual order', () => {
        expect(envKindsPresent(company(), SF)).toEqual([
            'production',
            'staging',
        ])
        // billing lives outside the group and has no instances anyway.
        expect(envKindsPresent(company(), OPS)).toEqual([])
    })

    it('counts services as the direct children of a group that are not groups', () => {
        expect(serviceNodes(company(), SF).map((entry) => entry.id)).toEqual([
            SHOP,
            DB,
        ])
        expect(serviceNodes(company(), ORG).map((entry) => entry.id)).toEqual([
            SHOP,
            DB,
            BILLING,
        ])
    })

    it('finds previews only when a node carries a preview id', () => {
        const graph = company()
        expect(previewNodeIds(graph, SF)).toEqual([])
        const withPreview: InfraGraph = {
            ...graph,
            nodes: [
                ...graph.nodes,
                node({
                    id: 'preview:pr-1',
                    kind: 'preview',
                    label: 'pr-1',
                    parentId: SHOP_STG,
                    previewId: 'pr-1',
                }),
            ],
        }
        expect(previewNodeIds(withPreview, SF)).toEqual(['preview:pr-1'])
        expect([
            ...(previewHighlight(withPreview, SF, 'previews') ?? []),
        ]).toEqual(['preview:pr-1'])
        expect(previewHighlight(withPreview, SF, 'both')).toBeNull()
        expect(previewHighlight(graph, SF, 'previews')).toBeNull()
    })
})

describe('from the controls to the canvas', () => {
    it('starts calm: all environments, previews on, boundary markers off', () => {
        const filters = filtersFor(DEFAULT_GRAPH_VIEW)
        expect(filters.envKinds).toEqual([...ALL_ENVS])
        expect(filters.showPreviews).toBe(true)
        expect(filters.kinds).not.toContain('network')
        expect(filters.kinds).toContain('instance')
        expect(filters.onlyCrossings).toBe(false)
    })

    it('maps the lens, the mode and the detail', () => {
        const filters = filtersFor({
            lens: 'staging',
            mode: 'long-lived',
            detail: 'components',
            onlyCrossings: true,
            query: 'db',
        })
        expect(filters.envKinds).toEqual(['staging'])
        expect(filters.showPreviews).toBe(false)
        expect(filters.kinds).toContain('network')
        expect(filters.onlyCrossings).toBe(true)
        expect(filters.query).toBe('db')
    })

    it('opens more as the detail grows', () => {
        const graph = company()
        expect([...baseExpansion(graph, SF, 'services')].sort()).toEqual([SF])
        expect([...baseExpansion(graph, SF, 'instances')].sort()).toEqual(
            [DB, SF, SHOP].sort()
        )
        // Only the instance that holds a component opens; shop@staging and db@production are empty.
        expect([...baseExpansion(graph, SF, 'components')].sort()).toEqual(
            [DB, SF, SHOP, SHOP_PROD].sort()
        )
    })
})

describe('remembered choices', () => {
    it('round-trips a view without the search text', () => {
        const view = {
            lens: 'production',
            mode: 'long-lived',
            detail: 'instances',
            onlyCrossings: true,
            query: 'x',
        } as const
        expect(parseStoredView(serialiseView(view))).toEqual({
            ...view,
            query: '',
        })
    })

    it('ignores anything it did not write', () => {
        expect(parseStoredView(null)).toBeNull()
        expect(parseStoredView('nope')).toBeNull()
        expect(
            parseStoredView(
                '{"lens":"moon","mode":"both","detail":"services","onlyCrossings":false}'
            )
        ).toBeNull()
        expect(
            parseStoredView('{"lens":"all","mode":"both","detail":"services"}')
        ).toBeNull()
    })
})

describe('what is linked, for the whole group', () => {
    const model = buildLinks(company(), SF, null, {
        envKinds: ALL_ENVS,
        onlyCrossings: false,
    })

    it('writes the connections inside the group as sentences', () => {
        expect(model.wholeGroup).toBe(true)
        expect(model.subjectName).toBe('sf')
        expect(model.connections.map((row) => row.sentence)).toEqual([
            'shop calls db (binds, group exposure)',
            'shop@staging reaches db@production (crosses environments)',
        ])
        const first = model.connections[0]
        expect(first?.detail).toBe('DATABASE_URL')
        expect(first?.envNote).toBe(
            'shop: Production, Staging · db: Production'
        )
        expect(first?.href).toBe('/services/shop')
        // An instance end already says where it runs.
        expect(model.connections[1]?.envNote).toBe('')
    })

    it('collects the crossings that touch the group', () => {
        expect(model.crossings.map((row) => row.sentence)).toEqual([
            'billing reaches db (crosses groups)',
            'shop reaches billing (crosses groups)',
            'shop@staging reaches db@production (crosses environments)',
        ])
        expect(model.crossings[0]?.flags).toEqual(['crossProject'])
        expect(model.crossings[2]?.flags).toEqual(['crossEnv'])
    })

    it('lists what outside depends on, and what the group depends on outside', () => {
        expect(model.fromOutside.map((row) => row.sentence)).toEqual([
            'billing reaches db (crosses groups)',
        ])
        expect(model.usedBy).toEqual([
            {
                id: BILLING,
                name: 'billing',
                envs: [],
                distance: 1,
                href: '/services/billing',
            },
        ])
        expect(model.dependsOn).toEqual([
            {
                id: BILLING,
                name: 'billing',
                envs: [],
                distance: 1,
                href: '/services/billing',
            },
        ])
    })

    it('keeps only crossings when asked', () => {
        const risky = buildLinks(company(), SF, null, {
            envKinds: ALL_ENVS,
            onlyCrossings: true,
        })
        expect(risky.connections.map((row) => row.sentence)).toEqual([
            'shop@staging reaches db@production (crosses environments)',
        ])
    })
})

describe('what is linked, for one selected service', () => {
    const model = buildLinks(company(), SF, SHOP, {
        envKinds: ALL_ENVS,
        onlyCrossings: false,
    })

    it('lists every edge that touches it or something inside it, with the other end to focus', () => {
        expect(model.wholeGroup).toBe(false)
        expect(model.subjectName).toBe('shop')
        expect(
            model.connections.map((row) => [row.sentence, row.focusId])
        ).toEqual([
            ['shop reaches billing (crosses groups)', BILLING],
            ['shop calls db (binds, group exposure)', DB],
            [
                'shop@staging reaches db@production (crosses environments)',
                DB_PROD,
            ],
        ])
    })

    it('says what it needs, without its own containers', () => {
        expect(model.usedBy).toEqual([])
        expect(model.dependsOn.map((row) => [row.name, row.distance])).toEqual([
            ['billing', 1],
            ['db', 1],
            // shop@staging, inside the selection, is wired to db@production.
            ['db@production', 1],
        ])
        expect(model.fromOutside).toEqual([])
    })

    it('limits the environment notes to the environments shown', () => {
        const staging = buildLinks(company(), SF, SHOP, {
            envKinds: ['staging'],
            onlyCrossings: false,
        })
        const row = staging.connections.find((entry) =>
            entry.sentence.startsWith('shop calls db')
        )
        // db has no staging instance, so only shop is noted.
        expect(row?.envNote).toBe('shop: Staging')
    })

    it('names a component with its service and environment', () => {
        const part = buildLinks(company(), SF, WEB, {
            envKinds: ALL_ENVS,
            onlyCrossings: false,
        })
        expect(part.subjectName).toBe('shop/web@production')
        expect(part.connections).toEqual([])
    })
})
