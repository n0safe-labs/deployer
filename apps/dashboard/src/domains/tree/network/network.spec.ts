import { describe, expect, it } from 'vitest'

import {
    crossings,
    decisionTrail,
    describeImpact,
    describePolicy,
    networkVerdict,
    policyImpact,
    policyProblem,
    reachMatrix,
    redundantPolicy,
    serviceLabel,
    type PolicyDraft,
} from './network'
import { ROOT_ID, type ServicePort, type TreeState } from '../core/types'

function fixture(): TreeState {
    const g = (id: string, parentId: string | null, slug: string) => ({
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
    })
    const port: ServicePort = {
        id: 'p1',
        serviceId: 'db',
        name: 'postgres',
        number: 5432,
        protocol: 'tcp',
        exposure: { kind: 'group' },
        confirmed: true,
    }
    return {
        groups: [
            g(ROOT_ID, null, 'northwind'),
            g('sf', ROOT_ID, 'storefront'),
            g('ops', ROOT_ID, 'ops'),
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
        settings: [
            {
                id: 's1',
                nodeId: 'sf',
                key: 'network.boundary',
                value: true,
                enforced: false,
                envKind: null,
            },
        ],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [port],
        bindings: [
            {
                id: 'b1',
                consumerId: 'shop',
                providerPortId: 'p1',
                alias: 'db',
                envVar: 'DATABASE_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
        ],
        policies: [],
    }
}

describe('network verdict', () => {
    it('lets a sibling inside the group reach a group port', () => {
        expect(
            networkVerdict(fixture(), 'shop', {
                ...fixture().ports[0]!,
                exposure: { kind: 'group' },
            }).allowed
        ).toBe(true)
    })

    it('refuses a service outside the group distance', () => {
        const state = fixture()
        const verdict = networkVerdict(state, 'tool', state.ports[0]!)
        expect(verdict.allowed).toBe(false)
        expect(verdict.reason).toMatch(/does not reach/)
    })

    it('lets an explicit allow admit a caller the exposure refuses', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'pol',
                groupId: 'sf',
                effect: 'allow',
                fromServiceId: 'tool',
                toServiceId: 'db',
                port: 5432,
            },
        ]
        // Exposure is still checked before an allow: a distance that does not reach stays refused.
        expect(networkVerdict(state, 'tool', state.ports[0]!).allowed).toBe(
            false
        )
    })

    it('deny wins over everything, including a binding', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'pol',
                groupId: 'sf',
                effect: 'deny',
                fromServiceId: 'shop',
                toServiceId: 'db',
                port: null,
            },
        ]
        expect(networkVerdict(state, 'shop', state.ports[0]!).allowed).toBe(
            false
        )
    })

    it('reports a binding that leaves its boundary as a crossing', () => {
        const state = fixture()
        state.services = state.services.map((service) =>
            service.id === 'shop' ? { ...service, groupId: 'ops' } : service
        )
        state.ports = [
            {
                ...state.ports[0]!,
                exposure: { kind: 'ancestor', groupId: ROOT_ID },
            },
        ]
        expect(crossings(state)).toHaveLength(1)
    })
})

const draft = (patch: Partial<PolicyDraft> = {}): PolicyDraft => ({
    groupId: 'sf',
    effect: 'deny',
    fromServiceId: null,
    toServiceId: null,
    port: null,
    ...patch,
})

describe('policy sentences', () => {
    it('reads a rule as a sentence', () => {
        const state = fixture()
        expect(describePolicy(state, draft({ toServiceId: 'db' }))).toBe(
            'Deny calls from any service to db on any port'
        )
        expect(
            describePolicy(
                state,
                draft({
                    effect: 'allow',
                    fromServiceId: 'shop',
                    toServiceId: 'db',
                    port: 5432,
                })
            )
        ).toBe('Allow calls from shop to db on port 5432')
    })

    it('uses the full path when two services share a name', () => {
        const state = fixture()
        state.services = [
            ...state.services,
            {
                id: 'db2',
                groupId: 'ops',
                slug: 'db',
                name: 'db',
                projectId: null,
            },
        ]
        expect(serviceLabel(state, 'db')).toBe('northwind/storefront/db')
        expect(serviceLabel(state, 'shop')).toBe('shop')
    })

    it('says why a rule cannot be added', () => {
        const state = fixture()
        expect(policyProblem(state, draft())).toBeNull()
        expect(
            policyProblem(
                state,
                draft({ fromServiceId: 'db', toServiceId: 'db' })
            )
        ).toMatch(/reaches itself/)
        // `db` is not below the ops group.
        expect(
            policyProblem(state, draft({ groupId: 'ops', toServiceId: 'db' }))
        ).toMatch(/this group or below/)
        expect(policyProblem(state, draft({ port: 70000 }))).toMatch(
            /1 to 65535/
        )
    })
})

describe('policy impact', () => {
    it('counts the connections a deny would cut and the bindings that stop working', () => {
        const state = fixture()
        const impact = policyImpact(state, draft({ toServiceId: 'db' }))
        // shop → db and tool → db are the two pairs; tool is already refused by exposure.
        expect(impact.checked).toBe(2)
        expect(impact.denied.map((change) => change.consumerId)).toEqual([
            'shop',
        ])
        expect(impact.allowed).toEqual([])
        expect(impact.brokenBindings).toHaveLength(1)
        expect(describeImpact(state, impact)).toEqual([
            '1 connection would be denied: shop → db (bound as DATABASE_URL)',
        ])
    })

    it('counts the connections an allow would open once the boundary denies by default', () => {
        const state = fixture()
        state.bindings = []
        state.settings = [
            ...state.settings,
            {
                id: 's2',
                nodeId: 'sf',
                key: 'network.stance',
                value: 'deny-all',
                enforced: false,
                envKind: null,
            },
        ]
        expect(networkVerdict(state, 'shop', state.ports[0]!).allowed).toBe(
            false
        )
        const impact = policyImpact(
            state,
            draft({
                effect: 'allow',
                fromServiceId: 'shop',
                toServiceId: 'db',
                port: 5432,
            })
        )
        expect(impact.checked).toBe(1)
        expect(impact.allowed.map((change) => change.consumerId)).toEqual([
            'shop',
        ])
        expect(describeImpact(state, impact)).toEqual([
            '1 connection would be allowed: shop → db',
        ])
    })

    it('changes nothing when the exposure already refuses the caller', () => {
        const state = fixture()
        const impact = policyImpact(
            state,
            draft({ fromServiceId: 'tool', toServiceId: 'db' })
        )
        expect(impact.checked).toBe(1)
        expect(impact.denied).toEqual([])
        expect(describeImpact(state, impact)).toEqual([
            'No existing connection changes.',
        ])
    })

    it('says so when no port is covered yet', () => {
        const state = fixture()
        state.ports = []
        expect(describeImpact(state, policyImpact(state, draft()))).toEqual([
            'No service opens a port this rule covers yet, so nothing changes today.',
        ])
    })
})

describe('redundant policy', () => {
    it('is quiet for a rule that changes something', () => {
        expect(
            redundantPolicy(fixture(), draft({ toServiceId: 'db' }))
        ).toBeNull()
    })

    it('flags a rule that changes nothing', () => {
        expect(
            redundantPolicy(
                fixture(),
                draft({ fromServiceId: 'tool', toServiceId: 'db' })
            )?.kind
        ).toBe('no-effect')
    })

    it('flags an exact duplicate in the same group', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'x',
                groupId: 'sf',
                effect: 'deny',
                fromServiceId: null,
                toServiceId: 'db',
                port: null,
            },
        ]
        expect(redundantPolicy(state, draft({ toServiceId: 'db' }))?.kind).toBe(
            'duplicate'
        )
    })

    it('flags a rule a group above already covers, and an allow a deny shadows', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'x',
                groupId: ROOT_ID,
                effect: 'deny',
                fromServiceId: null,
                toServiceId: null,
                port: null,
            },
        ]
        const covered = redundantPolicy(
            state,
            draft({ fromServiceId: 'shop', toServiceId: 'db' })
        )
        expect(covered?.kind).toBe('covered')
        expect(covered?.message).toContain(
            'Deny calls from any service to any service on any port'
        )
        expect(
            redundantPolicy(
                state,
                draft({
                    effect: 'allow',
                    fromServiceId: 'shop',
                    toServiceId: 'db',
                })
            )?.kind
        ).toBe('shadowed')
    })
})

describe('reach matrix', () => {
    it('decides every pair of the group with the verdict', () => {
        const state = fixture()
        const matrix = reachMatrix(state, 'sf')
        // Sorted by path: db, then shop.
        expect(matrix.services.map((service) => service.id)).toEqual([
            'db',
            'shop',
        ])
        expect(
            matrix.cells.map((row) => row.map((cell) => cell.state))
        ).toEqual([
            ['same', 'none'],
            ['bound', 'same'],
        ])
    })

    it('shows a denied pair once a rule blocks it', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'x',
                groupId: 'sf',
                effect: 'deny',
                fromServiceId: 'shop',
                toServiceId: 'db',
                port: null,
            },
        ]
        const cell = reachMatrix(state, 'sf').cells[1]![0]!
        expect(cell.state).toBe('denied')
        expect(cell.allowedCount).toBe(0)
    })
})

describe('decision trail', () => {
    it('walks a bound call down to the binding and leaves the stance unreached', () => {
        const state = fixture()
        const { verdict, steps } = decisionTrail(state, 'shop', state.ports[0]!)
        expect(verdict.allowed).toBe(true)
        expect(steps.map((step) => step.outcome)).toEqual([
            'No match',
            'Within reach',
            'No match',
            'Bound',
            'Not reached',
        ])
        expect(steps.findIndex((step) => step.decisive)).toBe(3)
    })

    it('stops at exposure for a caller out of reach and links to the port', () => {
        const state = fixture()
        const { steps } = decisionTrail(state, 'tool', state.ports[0]!)
        expect(steps.map((step) => step.outcome)).toEqual([
            'No match',
            'Out of reach',
            'Not reached',
            'Not reached',
            'Not reached',
        ])
        expect(steps[1]?.decisive).toBe(true)
        expect(steps[1]?.sentence).toMatch(/outside that distance/)
        expect(steps[1]?.target).toEqual({
            kind: 'service',
            nodeId: 'db',
            label: 'Change the exposure of postgres',
        })
    })

    it('names the rule that blocked the call', () => {
        const state = fixture()
        state.policies = [
            {
                id: 'x',
                groupId: 'sf',
                effect: 'deny',
                fromServiceId: 'shop',
                toServiceId: 'db',
                port: null,
            },
        ]
        const { steps } = decisionTrail(state, 'shop', state.ports[0]!)
        expect(steps[0]?.outcome).toBe('Blocked')
        expect(steps[0]?.sentence).toBe(
            'Blocked by the rule “Deny calls from shop to db on any port”.'
        )
        expect(steps[0]?.target).toEqual({
            kind: 'rules',
            nodeId: 'sf',
            label: 'Open the rules of storefront',
        })
    })
})
