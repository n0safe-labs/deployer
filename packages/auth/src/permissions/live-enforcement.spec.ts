import { describe, expect, it } from 'vitest'

import { PermissionResolver, evaluate } from './index'
import {
    catalogueAssignments,
    parseNodeSelector,
    resolveNodeSelector,
} from './index'

import type { NodeInventoryEntry, PermissionSnapshot, Grant } from './index'
import type { Permission } from '../authz'

const platform = { kind: 'platform' } as const
const projectA = { kind: 'project', id: 'a' } as const

const allow = (overrides: Partial<Grant> = {}): Grant => ({
    id: 'g-allow',
    subjectId: 'u1',
    effect: 'allow',
    target: { kind: 'permission', permission: 'service:deploy' },
    scope: platform,
    ...overrides,
})

describe('shared live condition enforcement', () => {
    const facts = (overrides: Record<string, unknown> = {}) => ({
        actorId: 'u1',
        ownerId: null,
        environmentKind: null,
        now: Date.parse('2026-12-07T10:00:00.000Z'),
        ...overrides,
    })

    it('evaluates every typed condition in the pure grant evaluator', () => {
        const base = {
            actorId: 'u1',
            permission: 'service:deploy' as Permission,
            scope: projectA,
            lineage: [projectA, platform],
            roles: {},
        }
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: { kind: 'owner', params: { ownerId: 'u1' } },
                    }),
                ],
                facts: facts(),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: {
                            kind: 'environment',
                            params: { kind: 'production' },
                        },
                    }),
                ],
                facts: facts({ environmentKind: 'production' }),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: {
                            kind: 'time',
                            params: { notAfter: '2026-12-08T00:00:00.000Z' },
                        },
                    }),
                ],
                facts: facts(),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: { kind: 'ip', params: { ip: '10.0.0.1' } },
                    }),
                ],
                facts: facts({ ip: '10.0.0.1' }),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: {
                            kind: 'cidr',
                            params: { cidr: '10.0.0.0/8' },
                        },
                    }),
                ],
                facts: facts({ ip: '10.1.2.3' }),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: {
                            kind: 'ip-range',
                            params: { from: '10.0.0.1', to: '10.0.0.9' },
                        },
                    }),
                ],
                facts: facts({ ip: '10.0.0.5' }),
            }).allowed
        ).toBe(true)
        expect(
            evaluate({
                ...base,
                grants: [
                    allow({
                        condition: { kind: 'weekday', params: { days: [1] } },
                    }),
                ],
                facts: facts(),
            }).allowed
        ).toBe(true)
    })

    it('fails closed on missing IP with the typed client_ip_unavailable refusal', () => {
        const decision = evaluate({
            actorId: 'u1',
            permission: 'service:deploy',
            scope: projectA,
            lineage: [projectA, platform],
            roles: {},
            grants: [
                allow({
                    condition: { kind: 'cidr', params: { cidr: '10.0.0.0/8' } },
                }),
            ],
            facts: facts(),
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'condition-failed',
            conditionRefusal: 'client_ip_unavailable',
        })
    })

    it('keeps a deny whose unknown condition cannot be evaluated fail-closed', () => {
        const decision = evaluate({
            actorId: 'u1',
            permission: 'service:deploy',
            scope: projectA,
            lineage: [projectA, platform],
            roles: {},
            grants: [
                allow(),
                allow({
                    id: 'g-deny',
                    effect: 'deny',
                    condition: { kind: 'unknown', params: { rawKind: 'geo' } },
                }),
            ],
            facts: facts(),
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'explicit-deny',
            conditionRefusal: 'unknown-condition',
        })
    })
})

describe('PermissionResolver conditioned snapshots', () => {
    const request = {
        subjectId: 'u1',
        scope: projectA,
        lineage: [projectA, platform],
    }

    it('allows only when the condition matches the supplied request facts', async () => {
        const snapshot: PermissionSnapshot = {
            epoch: 1,
            roles: [],
            grants: [
                allow({
                    condition: {
                        kind: 'cidr',
                        params: { cidr: '10.0.0.0/8' },
                    },
                }),
            ],
        }
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        expect(
            (
                await resolver.decide({
                    ...request,
                    permission: 'service:deploy',
                    facts: { now: 1_000, ip: '10.1.2.3' },
                })
            ).allowed
        ).toBe(true)
        const missingIp = await resolver.decide({
            ...request,
            permission: 'service:deploy',
            facts: { now: 1_000 },
        })
        expect(missingIp).toMatchObject({
            allowed: false,
            code: 'condition-failed',
            conditionRefusal: 'client_ip_unavailable',
        })
        expect(
            await resolver.capabilities({
                ...request,
                facts: { now: 1_000 },
            })
        ).toEqual([])
        expect(
            await resolver.capabilities({
                ...request,
                facts: { now: 1_000, ip: '10.1.2.3' },
            })
        ).toEqual(['service:deploy'])
    })

    it('never applies an allow with an unknown condition and fails closed on missing environment facts', async () => {
        const snapshot: PermissionSnapshot = {
            epoch: 1,
            roles: [],
            grants: [
                allow({
                    condition: {
                        kind: 'environment',
                        params: { kind: 'production' },
                    },
                }),
                allow({
                    id: 'g-unknown',
                    target: { kind: 'permission', permission: 'service:read' },
                    condition: { kind: 'unknown', params: { rawKind: 'geo' } },
                }),
            ],
        }
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        expect(
            await resolver.capabilities({ ...request, facts: { now: 1_000 } })
        ).toEqual([])
        expect(
            await resolver.capabilities({
                ...request,
                facts: { now: 1_000, environmentKind: 'production' },
            })
        ).toEqual(['service:deploy'])
    })

    it('exposes snapshot violations on decisions fail-closed', async () => {
        const snapshot: PermissionSnapshot = {
            epoch: 1,
            roles: [],
            grants: [],
            violations: [
                {
                    code: 'node_selector_unresolved',
                    permission: null,
                    grantId: 'g-selector',
                    dependency: 'node_inventory',
                    detail: 'cluster_nodes node inventory is unavailable',
                },
            ],
        }
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        const decision = await resolver.decide({
            ...request,
            permission: 'service:deploy',
            facts: { now: 1_000 },
        })
        expect(decision.allowed).toBe(false)
        expect(decision.violations).toEqual(snapshot.violations)
    })

    it('keeps a deny whose condition cannot be evaluated active (fail-closed)', async () => {
        const snapshot: PermissionSnapshot = {
            epoch: 1,
            roles: [],
            grants: [
                allow(),
                allow({
                    id: 'g-deny',
                    effect: 'deny',
                    condition: { kind: 'unknown', params: { rawKind: 'geo' } },
                }),
            ],
        }
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        expect(
            await resolver.capabilities({ ...request, facts: { now: 1_000 } })
        ).toEqual([])
        expect(
            (
                await resolver.decide({
                    ...request,
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(false)
    })
})

describe('node selector resolution and catalogue assignments', () => {
    const nodes: NodeInventoryEntry[] = [
        { nodeId: 'n1', labels: { region: 'eu', tier: 'edge' } },
        { nodeId: 'n2', labels: { region: 'us' } },
        { nodeId: 'n3', labels: null },
    ]

    it('matches empty selectors on every node and keyed selectors exactly', () => {
        expect(resolveNodeSelector({}, nodes)).toEqual({
            ok: true,
            nodeIds: ['n1', 'n2', 'n3'],
        })
        expect(resolveNodeSelector({ region: 'eu' }, nodes)).toEqual({
            ok: true,
            nodeIds: ['n1'],
        })
        expect(
            resolveNodeSelector({ region: 'eu', tier: 'edge' }, nodes)
        ).toEqual({ ok: true, nodeIds: ['n1'] })
        expect(resolveNodeSelector({ region: 'ap' }, nodes)).toEqual({
            ok: true,
            nodeIds: [],
        })
        expect(parseNodeSelector({ region: 'eu', bad: 1 })).toBeNull()
        expect(resolveNodeSelector(null, nodes)).toMatchObject({ ok: false })
        expect(resolveNodeSelector(['eu'], nodes)).toMatchObject({ ok: false })
    })

    it('expands node_selector assignments to concrete node scopes with conditions preserved', () => {
        const result = catalogueAssignments({
            rows: [
                {
                    id: 'g-selector',
                    subjectType: 'user',
                    subjectId: 'u1',
                    roleId: 'r1',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: { region: 'eu' },
                    effect: 'allow',
                    conditionJson: null,
                    conditionKind: 'owner',
                    conditionParams: { ownerId: 'u1' },
                    conditionReason: null,
                },
                {
                    id: 'g-invalid-role',
                    subjectType: 'user',
                    subjectId: 'u1',
                    roleId: 'missing',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: {},
                    effect: 'allow',
                },
            ],
            roleNameById: new Map([['r1', 'node-operator']]),
            nodes,
        })
        expect(result.violations).toEqual([])
        expect(result.assignments).toEqual([
            expect.objectContaining({
                id: 'g-selector:n1',
                role: 'node-operator',
                scope: { kind: 'node', id: 'n1' },
                condition: { kind: 'owner', params: { ownerId: 'u1' } },
            }),
        ])
    })

    it('omits selectors fail-closed with a typed violation when inventory is unavailable', () => {
        const result = catalogueAssignments({
            rows: [
                {
                    id: 'g-selector',
                    subjectType: 'user',
                    subjectId: 'u1',
                    roleId: 'r1',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: { region: 'eu' },
                    effect: 'allow',
                },
            ],
            roleNameById: new Map([['r1', 'node-operator']]),
            nodes: null,
            inventoryUnavailableReason: 'relation cluster_nodes does not exist',
        })
        expect(result.assignments).toEqual([])
        expect(result.violations).toEqual([
            {
                code: 'node_selector_unresolved',
                permission: null,
                grantId: 'g-selector',
                dependency: 'node_inventory',
                detail: expect.stringContaining('cluster_nodes'),
            },
        ])
    })
})
