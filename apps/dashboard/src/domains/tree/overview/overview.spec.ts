import { describe, expect, it } from 'vitest'

import { attentionOf, figuresOf } from './overview'
import { EMPTY_CONTEXT } from '../schema/types'
import { ROOT_ID, type GroupNode, type TreeState } from '../core/types'

import type { ReadinessContext } from './readiness'

function group(
    id: string,
    parentId: string | null,
    slug: string,
    extra: Partial<GroupNode> = {}
): GroupNode {
    return {
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
        ...extra,
    }
}

/**
 * northwind (company)
 *   storefront  (real project p1, owner team-a, boundary, declares development / staging / production)
 *     eu
 *       api
 *     shop      (runs in production)
 *   ops         (browser only, declares staging)
 *     tool
 *   misc        (empty)
 *   _internal   (reserved)
 *     hidden
 */
function fixture(): TreeState {
    return {
        groups: [
            group(ROOT_ID, null, 'northwind'),
            group('sf', ROOT_ID, 'storefront', { projectId: 'p1' }),
            group('eu', 'sf', 'eu'),
            group('ops', ROOT_ID, 'ops'),
            group('misc', ROOT_ID, 'misc'),
            group('int', ROOT_ID, '_internal', { reserved: true }),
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
                id: 'api',
                groupId: 'eu',
                slug: 'api',
                name: 'api',
                projectId: null,
            },
            {
                id: 'tool',
                groupId: 'ops',
                slug: 'tool',
                name: 'tool',
                projectId: null,
            },
            {
                id: 'hidden',
                groupId: 'int',
                slug: 'hidden',
                name: 'hidden',
                projectId: null,
            },
        ],
        settings: [
            {
                id: 's1',
                nodeId: 'sf',
                key: 'ownership.owner',
                value: 'team-a',
                enforced: false,
                envKind: null,
            },
            {
                id: 's2',
                nodeId: 'sf',
                key: 'network.boundary',
                value: true,
                enforced: false,
                envKind: null,
            },
            {
                id: 's3',
                nodeId: ROOT_ID,
                key: 'runner.nonRoot',
                value: true,
                enforced: true,
                envKind: null,
            },
        ],
        environments: [
            {
                id: 'e1',
                nodeId: 'sf',
                name: 'development',
                kind: 'development',
                order: 0,
                enforced: false,
            },
            {
                id: 'e2',
                nodeId: 'sf',
                name: 'staging',
                kind: 'staging',
                order: 1,
                enforced: false,
            },
            {
                id: 'e3',
                nodeId: 'sf',
                name: 'production',
                kind: 'production',
                order: 2,
                enforced: true,
            },
            {
                id: 'e4',
                nodeId: 'ops',
                name: 'staging',
                kind: 'staging',
                order: 1,
                enforced: false,
            },
        ],
        serviceEnvironments: { shop: ['e3'] },
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

describe('figuresOf', () => {
    it('counts the whole company and leaves reserved groups out', () => {
        // Groups below the company: storefront, eu, ops, misc (4); _internal is reserved.
        // Services: shop, api, tool (3); `hidden` sits in a reserved group.
        // Environment names: development, staging, production (3); staging on ops is the same name.
        // Boundaries: only storefront sets it; eu inherits it and is not a boundary of its own.
        // Enforced: the root setting (1) and the production declaration (1).
        expect(figuresOf(fixture())).toEqual({
            groups: 4,
            services: 3,
            environments: 3,
            boundaries: 1,
            enforced: 2,
        })
    })

    it('is all zeros for an empty tree', () => {
        const empty: TreeState = {
            groups: [],
            services: [],
            settings: [],
            environments: [],
            serviceEnvironments: {},
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        }
        expect(figuresOf(empty)).toEqual({
            groups: 0,
            services: 0,
            environments: 0,
            boundaries: 0,
            enforced: 0,
        })
    })
})

describe('attentionOf', () => {
    it('lists each kind once per cause, most useful kinds first, then by path', () => {
        const items = attentionOf(fixture())
        // `tool` is not listed: ops sees exactly one environment (staging), so it runs there without a choice.
        expect(items.map((item) => item.id)).toEqual([
            'no-environment:eu',
            'preview:ops',
            'no-owner:grp:root',
            'empty:misc',
        ])
    })

    it('flags a service with no environment chosen while its group declares some', () => {
        const items = attentionOf(fixture()).filter(
            (item) => item.kind === 'no-environment'
        )
        expect(items.map((item) => item.message)).toEqual([
            'api has no environment chosen. eu declares development, staging, production.',
        ])
        expect(items[0]?.href).toBe('/services/api')
        // tool sees one environment only, so it runs there and is not listed.
        expect(items.some((item) => item.message.startsWith('tool'))).toBe(
            false
        )
        // shop chose production, so it is not listed.
        expect(items.some((item) => item.message.startsWith('shop'))).toBe(
            false
        )
    })

    it('says "N services" and links to the group when several are in the same group', () => {
        const state = fixture()
        state.services.push({
            id: 'api2',
            groupId: 'eu',
            slug: 'api2',
            name: 'api2',
            projectId: null,
        })
        const item = attentionOf(state).find(
            (entry) => entry.id === 'no-environment:eu'
        )
        expect(item?.message).toBe(
            '2 services in eu have no environment chosen. The group declares development, staging, production.'
        )
        expect(item?.href).toBe('/groups/northwind/storefront/eu')
    })

    it('flags only the browser-only group that holds services, not one under a project', () => {
        const items = attentionOf(fixture()).filter(
            (item) => item.kind === 'preview'
        )
        expect(items).toHaveLength(1)
        expect(items[0]?.message).toBe(
            'ops holds 1 service but exists only in this browser, as a Preview group.'
        )
    })

    it('names the highest group with no owner and counts the unowned groups below it', () => {
        // The owner is set on storefront, so storefront and eu resolve one. The company, ops and misc do not.
        const items = attentionOf(fixture()).filter(
            (item) => item.kind === 'no-owner'
        )
        expect(items).toHaveLength(1)
        expect(items[0]?.message).toBe(
            'northwind has no owner, and neither do 2 groups below it.'
        )
        expect(items[0]?.href).toBe('/groups/northwind')
    })

    it('flags an empty group, never the company or a reserved group', () => {
        const items = attentionOf(fixture()).filter(
            (item) => item.kind === 'empty'
        )
        expect(items.map((item) => item.id)).toEqual(['empty:misc'])
    })

    it('flags a service more than 6 levels down, not one exactly at level 6', () => {
        // northwind is level 1; g2..g6 are levels 2..6. A service in g5 is level 6, one in g6 is level 7.
        const groups = [group(ROOT_ID, null, 'northwind')]
        for (let level = 2; level <= 6; level += 1)
            groups.push(
                group(
                    `g${String(level)}`,
                    level === 2 ? ROOT_ID : `g${String(level - 1)}`,
                    `g${String(level)}`
                )
            )
        const state: TreeState = {
            groups,
            services: [
                {
                    id: 'ok',
                    groupId: 'g5',
                    slug: 'ok',
                    name: 'ok',
                    projectId: null,
                },
                {
                    id: 'deep',
                    groupId: 'g6',
                    slug: 'deep',
                    name: 'deep',
                    projectId: null,
                },
            ],
            settings: [],
            environments: [],
            serviceEnvironments: {},
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        }
        const items = attentionOf(state).filter(
            (item) => item.kind === 'too-deep'
        )
        expect(items).toHaveLength(1)
        expect(items[0]?.path).toBe('northwind/g2/g3/g4/g5/g6/deep')
        expect(items[0]?.message).toBe(
            'deep sits 7 levels down. Paths deeper than 6 levels are hard to read and to move.'
        )
        expect(items[0]?.href).toBe('/services/deep')
    })

    describe('setup, from readiness', () => {
        const ready: ReadinessContext = {
            ...EMPTY_CONTEXT,
            providersChecked: true,
        }
        const setupOf = (state: TreeState, ctx: ReadinessContext = ready) =>
            attentionOf(state, ctx).filter((item) => item.kind === 'setup')

        it('lists no setup item without the readiness context, so nothing is claimed about unread providers', () => {
            expect(
                attentionOf(fixture()).some((item) => item.kind === 'setup')
            ).toBe(false)
        })

        it('lists nothing while the connected providers are unknown', () => {
            expect(
                setupOf(fixture(), { ...ready, providersChecked: false })
            ).toEqual([])
        })

        it('lists one item per group at the highest group where something is unmet, blocking first', () => {
            // The company declares no environment (blocking); misc has none either but sits under it, so it is counted, not listed.
            // storefront declares production and holds services, so the missing alert channel is listed there; eu inherits the same gap.
            const items = setupOf(fixture())
            expect(items.map((item) => item.id)).toEqual([
                'setup:grp:root',
                'setup:sf',
            ])
            expect(items[0]?.message).toBe('northwind has no environment.')
            expect(items[0]?.setup).toEqual({
                groupId: ROOT_ID,
                requirementIds: ['env.declared'],
                blocking: true,
            })
            expect(items[0]?.actionLabel).toBe('Declare')
            expect(items[0]?.href).toBe('/groups/northwind?tab=environments')
            expect(items[1]?.message).toBe('storefront has no alert channel.')
            expect(items[1]?.setup?.blocking).toBe(false)
        })

        it('lists setup before the other kinds', () => {
            expect(attentionOf(fixture(), ready)[0]?.kind).toBe('setup')
        })

        it('always lists blocking drift, with how many services are affected', () => {
            const state = fixture()
            state.settings.push({
                id: 'g1',
                nodeId: ROOT_ID,
                key: 'providers.gitHost',
                value: 'gone',
                enforced: false,
                envKind: null,
            })
            const ctx: ReadinessContext = {
                ...ready,
                providers: {
                    ...EMPTY_CONTEXT.providers,
                    git: [{ value: 'gh', label: 'GitHub (acme)' }],
                },
            }
            const items = setupOf(state, ctx)
            expect(items.map((item) => item.id)).toEqual([
                'setup:grp:root',
                'setup:sf',
            ])
            const root = items[0]
            expect(root?.message).toContain(
                'northwind: Git host "gone" is disconnected. Choose another one. 3 services below may be affected.'
            )
            expect(root?.setup).toEqual({
                groupId: ROOT_ID,
                requirementIds: ['env.declared', 'source.git'],
                blocking: true,
            })
        })

        it('leaves recommended items out for a group that holds no services', () => {
            const state = fixture()
            state.services = []
            expect(setupOf(state).map((item) => item.id)).toEqual([
                'setup:grp:root',
            ])
        })

        it('keeps the no-owner kind as a view of the owner requirement', () => {
            expect(
                attentionOf(fixture(), ready)
                    .filter((item) => item.kind === 'no-owner')
                    .map((item) => item.message)
            ).toEqual([
                'northwind has no owner, and neither do 2 groups below it.',
            ])
        })
    })

    it('has nothing to say about an empty tree', () => {
        expect(
            attentionOf({
                groups: [],
                services: [],
                settings: [],
                environments: [],
                serviceEnvironments: {},
                blueprints: [],
                ports: [],
                bindings: [],
                policies: [],
            })
        ).toEqual([])
    })
})
