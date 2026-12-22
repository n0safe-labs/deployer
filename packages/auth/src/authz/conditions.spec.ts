import { describe, expect, it } from 'vitest'

import {
    conditionFailure,
    conditionFromStoredGrant,
    conditionRefusal,
    conditionSummary,
    decide,
    evaluateCondition,
    groupGrantPermissions,
    parseStoredGrantCondition,
    resolveGroupGrantChain,
    type Condition,
    type Facts,
} from './index'

const facts = (overrides: Partial<Facts> = {}): Facts => ({
    actorId: 'u1',
    ownerId: null,
    environmentKind: null,
    now: Date.parse('2026-12-07T10:00:00.000Z'),
    ...overrides,
})

describe('shared condition evaluation', () => {
    it('keeps the legacy ownerOnly and notEnvironment conditions working', () => {
        expect(conditionFailure({ ownerOnly: true }, facts())).toBe(
            'owner only'
        )
        expect(
            conditionFailure({ ownerOnly: true }, facts({ ownerId: 'u1' }))
        ).toBeNull()
        expect(
            conditionFailure(
                { notEnvironment: ['production'] },
                facts({ environmentKind: 'production' })
            )
        ).toBe('not allowed in production')
        expect(
            conditionFailure(
                { notEnvironment: ['production'] },
                facts({ environmentKind: 'staging' })
            )
        ).toBeNull()

        const decision = decide({
            permission: 'service:deploy',
            scope: { kind: 'platform' },
            capabilities: {
                permissions: ['service:deploy'],
                sources: ['test'],
            },
            facts: facts(),
            condition: { notEnvironment: ['production'] },
        })
        expect(decision).toMatchObject({
            allowed: true,
            conditionRefusal: null,
        })
    })

    it('evaluates owner', () => {
        const condition: Condition = {
            kind: 'owner',
            params: { ownerId: 'u1' },
        }
        expect(evaluateCondition(condition, facts())).toEqual({ ok: true })
        expect(evaluateCondition(condition, facts({ actorId: 'u2' }))).toEqual({
            ok: false,
            refusal: 'condition-not-met',
            reason: 'owner is u1, not the subject',
        })
        expect(
            evaluateCondition({ kind: 'owner', params: {} }, facts())
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
    })

    it('evaluates environment and fails closed on missing facts', () => {
        const condition: Condition = {
            kind: 'environment',
            params: { kind: 'production' },
        }
        expect(
            evaluateCondition(
                condition,
                facts({ environmentKind: 'production' })
            )
        ).toEqual({ ok: true })
        expect(
            evaluateCondition(condition, facts({ environmentKind: 'staging' }))
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        expect(evaluateCondition(condition, facts())).toMatchObject({
            ok: false,
            refusal: 'missing-request-fact',
        })
    })

    it('evaluates time windows including invalid params', () => {
        const condition: Condition = {
            kind: 'time',
            params: {
                notBefore: '2026-12-01T00:00:00.000Z',
                notAfter: '2026-12-10T00:00:00.000Z',
            },
        }
        expect(evaluateCondition(condition, facts())).toEqual({ ok: true })
        expect(
            evaluateCondition(
                condition,
                facts({ now: Date.parse('2026-11-30T00:00:00.000Z') })
            )
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        expect(
            evaluateCondition(
                condition,
                facts({ now: Date.parse('2026-12-10T00:00:00.000Z') })
            )
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        expect(
            evaluateCondition(
                { kind: 'time', params: { notAfter: 'not-a-date' } },
                facts()
            )
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
        expect(
            evaluateCondition(
                { kind: 'time', params: { notBefore: 12 } },
                facts()
            )
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
    })

    it('evaluates ip and reports client_ip_unavailable when the IP fact is absent', () => {
        const condition: Condition = {
            kind: 'ip',
            params: { ip: '10.0.0.1' },
        }
        expect(evaluateCondition(condition, facts())).toEqual({
            ok: false,
            refusal: 'client_ip_unavailable',
            reason: 'condition requires request facts (ip)',
        })
        expect(conditionFailure(condition, facts())).toContain(
            'requires request facts (ip)'
        )
        expect(conditionRefusal(condition, facts())).toBe(
            'client_ip_unavailable'
        )
        expect(evaluateCondition(condition, facts({ ip: '10.0.0.1' }))).toEqual(
            { ok: true }
        )
        expect(
            evaluateCondition(condition, facts({ ip: '10.0.0.2' }))
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        expect(
            evaluateCondition(
                { kind: 'ip', params: {} },
                facts({ ip: '1.1.1.1' })
            )
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
    })

    it('evaluates canonical IPv4/IPv6 cidr conditions', () => {
        const v4: Condition = { kind: 'cidr', params: { cidr: '10.0.0.0/8' } }
        expect(evaluateCondition(v4, facts())).toMatchObject({
            ok: false,
            refusal: 'client_ip_unavailable',
        })
        expect(evaluateCondition(v4, facts({ ip: '10.1.2.3' }))).toEqual({
            ok: true,
        })
        expect(evaluateCondition(v4, facts({ ip: '11.0.0.1' }))).toMatchObject({
            ok: false,
            refusal: 'condition-not-met',
        })
        const v6: Condition = {
            kind: 'cidr',
            params: { cidr: '2001:db8::/32' },
        }
        expect(evaluateCondition(v6, facts({ ip: '2001:db8::1' }))).toEqual({
            ok: true,
        })
        expect(evaluateCondition(v6, facts({ ip: '10.0.0.1' }))).toMatchObject({
            ok: false,
            refusal: 'condition-not-met',
        })
        for (const cidr of [
            '10.0.0.1/8',
            '10.0.0.0/33',
            '10.0.0.0',
            'not-a-cidr',
        ]) {
            expect(
                evaluateCondition(
                    { kind: 'cidr', params: { cidr } },
                    facts({ ip: '10.0.0.1' })
                )
            ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
        }
        expect(evaluateCondition(v4, facts({ ip: '999.0.0.1' }))).toMatchObject(
            { ok: false, refusal: 'condition-not-met' }
        )
    })

    it('evaluates inclusive IPv4/IPv6 ip-range conditions', () => {
        const v4: Condition = {
            kind: 'ip-range',
            params: { from: '10.0.0.10', to: '10.0.0.20' },
        }
        expect(evaluateCondition(v4, facts())).toMatchObject({
            ok: false,
            refusal: 'client_ip_unavailable',
        })
        for (const ip of ['10.0.0.10', '10.0.0.15', '10.0.0.20']) {
            expect(evaluateCondition(v4, facts({ ip }))).toEqual({ ok: true })
        }
        for (const ip of ['10.0.0.9', '10.0.0.21', 'not-an-ip']) {
            expect(evaluateCondition(v4, facts({ ip }))).toMatchObject({
                ok: false,
                refusal: 'condition-not-met',
            })
        }
        const v6: Condition = {
            kind: 'ip-range',
            params: { from: '2001:db8::', to: '2001:db8::ff' },
        }
        expect(evaluateCondition(v6, facts({ ip: '2001:db8::a' }))).toEqual({
            ok: true,
        })
        expect(
            evaluateCondition(v6, facts({ ip: '2001:db8::100' }))
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        for (const params of [
            { from: '10.0.0.20', to: '10.0.0.10' },
            { from: '10.0.0.1', to: '2001:db8::1' },
            { from: '10.0.0.1' },
            { from: 'bad', to: '10.0.0.2' },
        ]) {
            expect(
                evaluateCondition(
                    { kind: 'ip-range', params },
                    facts({ ip: '10.0.0.1' })
                )
            ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
        }
    })

    it('evaluates UTC weekday and rejects malformed day lists', () => {
        const condition: Condition = {
            kind: 'weekday',
            params: { days: [1, 3] },
        }
        expect(evaluateCondition(condition, facts())).toEqual({ ok: true })
        expect(
            evaluateCondition(
                condition,
                facts({ now: Date.parse('2026-12-06T23:59:59.000Z') })
            )
        ).toMatchObject({ ok: false, refusal: 'condition-not-met' })
        for (const days of [[], [1, 1], [7], [-1], [1.5], ['1'], null]) {
            expect(
                evaluateCondition(
                    { kind: 'weekday', params: { days } },
                    facts()
                )
            ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
            expect(
                conditionSummary({ kind: 'weekday', params: { days } })
            ).toContain('invalid')
        }
    })

    it('fails closed on unknown conditions and preserves summaries', () => {
        expect(
            evaluateCondition(
                { kind: 'unknown', params: { rawKind: 'geo' } },
                facts()
            )
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
        expect(
            evaluateCondition({ kind: 'geo' as never, params: {} }, facts())
        ).toMatchObject({ ok: false, refusal: 'unknown-condition' })
        expect(
            conditionSummary({ kind: 'cidr', params: { cidr: '10.0.0.0/8' } })
        ).toContain('cidr 10.0.0.0/8')
        expect(
            conditionSummary({ kind: 'unknown', params: { rawKind: 'geo' } })
        ).toContain('unknown condition kind "geo"')
    })
})

describe('stored condition parsing', () => {
    const empty = {
        conditionJson: null,
        conditionKind: null,
        conditionParams: null,
        conditionReason: null,
    }

    it('reads typed sibling rows and raw JSONB rows', () => {
        expect(
            parseStoredGrantCondition({
                ...empty,
                conditionKind: 'ip',
                conditionParams: { ip: '10.0.0.1' },
                conditionReason: 'office',
            })
        ).toEqual({
            kind: 'ip',
            params: { ip: '10.0.0.1' },
            reason: 'office',
        })
        expect(
            parseStoredGrantCondition({
                ...empty,
                conditionJson: {
                    kind: 'weekday',
                    days: [1, 3],
                    reason: 'maintenance',
                },
            })
        ).toEqual({
            kind: 'weekday',
            params: { days: [1, 3] },
            reason: 'maintenance',
        })
    })

    it('keeps unknown/malformed conditions fail-closed and reason-only deny plain', () => {
        expect(
            parseStoredGrantCondition({
                ...empty,
                conditionJson: { kind: 'geo', region: 'eu' },
            })
        ).toEqual({
            kind: 'unknown',
            params: { region: 'eu', rawKind: 'geo' },
            reason: null,
        })
        expect(
            parseStoredGrantCondition({
                ...empty,
                conditionJson: { reason: 'incident lockdown' },
            })
        ).toBeNull()
        expect(
            conditionFromStoredGrant(
                {
                    conditionJson: { reason: 'malformed allow' },
                    conditionKind: null,
                    conditionParams: null,
                    conditionReason: null,
                },
                'allow'
            )
        ).toMatchObject({ kind: 'unknown' })
        expect(
            conditionFromStoredGrant(
                {
                    conditionJson: 'not-an-object',
                    conditionKind: null,
                    conditionParams: null,
                    conditionReason: null,
                },
                'allow'
            )
        ).toMatchObject({ kind: 'unknown' })
        expect(
            conditionFromStoredGrant(
                {
                    conditionJson: null,
                    conditionKind: 'cidr',
                    conditionParams: { cidr: '10.0.0.0/8' },
                    conditionReason: null,
                },
                'allow'
            )
        ).toEqual({ kind: 'cidr', params: { cidr: '10.0.0.0/8' } })
    })
})

describe('group grant mapping helpers', () => {
    it('maps group ladder roles to project capabilities and refuses invalid roles', () => {
        expect(groupGrantPermissions('developer')).toContain('service:deploy')
        expect(groupGrantPermissions('owner')).toContain('project:delete')
        expect(groupGrantPermissions('viewer')).toContain('project:read')
        expect(groupGrantPermissions('admin')).toBeNull()
        expect(groupGrantPermissions('')).toBeNull()
    })

    it('resolves a valid group chain and rejects cycles, depth, missing and tenant mismatch', () => {
        const rows = new Map([
            [
                'child',
                {
                    id: 'child',
                    parentId: 'root',
                    projectId: null,
                    organizationId: 'org1',
                },
            ],
            [
                'root',
                {
                    id: 'root',
                    parentId: null,
                    projectId: 'p1',
                    organizationId: 'org1',
                },
            ],
        ])
        const lookupGroup = (id: string) => rows.get(id)
        expect(
            resolveGroupGrantChain({
                groupId: 'child',
                lookupGroup,
                lookupProject: () => ({ organizationId: 'org1' }),
            })
        ).toMatchObject({
            ok: true,
            rootGroupId: 'root',
            projectId: 'p1',
        })
        expect(
            resolveGroupGrantChain({
                groupId: 'child',
                lookupGroup,
                lookupProject: () => ({ organizationId: 'org2' }),
            })
        ).toEqual({ ok: false, reason: 'tenant-mismatch' })

        const cyclic = new Map([
            [
                'a',
                {
                    id: 'a',
                    parentId: 'b',
                    projectId: null,
                    organizationId: 'org1',
                },
            ],
            [
                'b',
                {
                    id: 'b',
                    parentId: 'a',
                    projectId: null,
                    organizationId: 'org1',
                },
            ],
        ])
        expect(
            resolveGroupGrantChain({
                groupId: 'a',
                lookupGroup: (id) => cyclic.get(id),
            })
        ).toEqual({ ok: false, reason: 'cycle' })
        expect(
            resolveGroupGrantChain({ groupId: 'missing', lookupGroup })
        ).toEqual({ ok: false, reason: 'missing' })
        expect(
            resolveGroupGrantChain({
                groupId: 'a',
                lookupGroup: (id) => cyclic.get(id),
                maxDepth: 1,
            })
        ).toEqual({ ok: false, reason: 'depth-exceeded' })
        expect(
            resolveGroupGrantChain({
                groupId: 'unattached',
                lookupGroup: () => ({
                    id: 'unattached',
                    parentId: null,
                    projectId: null,
                    organizationId: 'org1',
                }),
            })
        ).toEqual({ ok: false, reason: 'unattached' })
    })
})
