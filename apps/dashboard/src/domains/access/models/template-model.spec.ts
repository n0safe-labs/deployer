import { describe, expect, it } from 'vitest'

import type { AccessEffectiveExplain } from '@deployer/bff-contracts'

import {
    applyTemplateToDraft,
    conditionRefusalLabel,
    diffTone,
    effectiveRows,
    explainSummary,
    GRANT_CONDITION_HINT,
    grantConditionParams,
    isRiskyPermission,
    liveViolations,
    localDateTimeToIso,
    simulationSummary,
    summarizeDiff,
    templateDiffFromSelection,
    unattributedSourceLabel,
    violationLabel,
    violationSummary,
    violationTone,
} from './template-model'

const template = {
    id: null,
    slug: 'release-manager',
    name: 'release-manager',
    label: 'Release manager',
    description: 'Ships releases.',
    scope: 'project' as const,
    baseRole: 'user',
    rank: 3,
    permissions: ['service:deploy', 'service:read', 'service:deploy'],
    system: false,
    source: 'system' as const,
}

describe('templateDiffFromSelection', () => {
    it('says what applying the template would add, remove and keep', () => {
        const diff = templateDiffFromSelection(
            ['service:deploy', 'service:read', 'role:read'],
            new Set(['service:read', 'user:list'])
        )

        expect(diff.added).toEqual(['role:read', 'service:deploy'])
        expect(diff.removed).toEqual(['user:list'])
        expect(diff.retained).toEqual(['service:read'])
        expect(diff.unchanged).toBe(false)
    })

    it('reports an identical selection as unchanged and de-duplicates the template', () => {
        const diff = templateDiffFromSelection(
            ['service:deploy', 'service:deploy'],
            new Set(['service:deploy'])
        )

        expect(diff).toEqual({
            added: [],
            removed: [],
            retained: ['service:deploy'],
            unchanged: true,
        })
    })
})

describe('applyTemplateToDraft', () => {
    it('clamps the rank and de-duplicates and sorts the permissions', () => {
        const applied = applyTemplateToDraft(
            { ...template, rank: 42 },
            {
                scope: 'global',
                rank: 0,
                label: '',
                description: '',
            },
            { maxRank: 5 }
        )

        expect(applied.scope).toBe('project')
        expect(applied.rank).toBe(5)
        expect(applied.permissions).toEqual(['service:deploy', 'service:read'])
        expect(applied.label).toBe('Release manager')
        expect(applied.description).toBe('Ships releases.')
    })

    it('never erases typed work and keeps a group scope the editor cannot offer', () => {
        const applied = applyTemplateToDraft(
            { ...template, scope: 'group', rank: -8 },
            {
                scope: 'node',
                rank: 1,
                label: 'My role',
                description: 'Mine.',
            }
        )

        expect(applied.scope).toBe('node')
        expect(applied.rank).toBe(-1)
        expect(applied.label).toBe('My role')
        expect(applied.description).toBe('Mine.')
    })
})

describe('template diff wording', () => {
    it('tones each kind so the word, not colour alone, carries the meaning', () => {
        expect(diffTone('added')).toBe('live')
        expect(diffTone('removed')).toBe('fault')
        expect(diffTone('retained')).toBe('idle')
    })

    it('counts the change in one sentence', () => {
        expect(
            summarizeDiff({
                added: ['a', 'b', 'c'],
                removed: ['d'],
            })
        ).toBe('+3 / −1 permissions')
        expect(summarizeDiff({ added: [], removed: [] })).toBe(
            'No permission change'
        )
    })
})

describe('simulationSummary', () => {
    const simulation = {
        before: ['service:read'],
        after: ['service:read', 'service:deploy'],
        added: ['service:deploy'],
        removed: [],
        denied: ['secret:reveal'],
    }

    it('describes before, after, adds, removals and what stays denied', () => {
        expect(simulationSummary(simulation)).toMatchObject({
            before: '1 permission before',
            after: '2 permissions after',
            added: 'Adds service:deploy',
            removed: 'Removes nothing',
            denied: 'Still denied: secret:reveal',
            risky: false,
        })
    })

    it('flags an added reveal or admin permission', () => {
        expect(isRiskyPermission('secret:reveal')).toBe(true)
        expect(isRiskyPermission('platform:admin')).toBe(true)
        expect(isRiskyPermission('service:deploy')).toBe(false)

        expect(
            simulationSummary({
                ...simulation,
                added: ['secret:reveal', 'service:deploy'],
            })
        ).toMatchObject({
            risky: true,
            riskyPermissions: ['secret:reveal'],
        })
    })
})

describe('effectiveRows', () => {
    const explain: AccessEffectiveExplain = {
        subjectId: 'u-1',
        scope: 'project',
        scopeId: 'p-1',
        permission: null,
        allowed: null,
        builtIn: ['role:read'],
        custom: ['service:deploy'],
        permissions: ['role:read', 'service:deploy'],
        denied: ['secret:reveal'],
        sources: ['support@project'],
        grants: [
            {
                id: 'g-1',
                source: 'role',
                role: 'release-manager',
                permissions: ['service:deploy'],
                scope: 'project',
                scopeId: 'p-1',
                effect: 'allow',
                expiresAt: '2027-01-01T00:00:00.000Z',
                notBefore: null,
                condition: { kind: 'time', summary: 'until 2027' },
                inherited: false,
            },
        ],
        decisions: [
            {
                permission: 'service:deploy',
                allowed: true,
                reason: 'granted by release-manager',
                grantId: 'g-1',
                expiresAt: '2027-01-01T00:00:00.000Z',
                conditions: [],
                conditionRefusal: null,
                violations: [],
            },
        ],
        unattributed: [],
        violations: [],
    }

    it('matches the decision to its grant and fills the permissions it did not enumerate', () => {
        const rows = effectiveRows(explain)

        expect(rows.map((row) => row.permission)).toEqual([
            'role:read',
            'secret:reveal',
            'service:deploy',
        ])
        expect(rows[2]).toMatchObject({
            allowed: true,
            grantId: 'g-1',
            source: 'role',
            role: 'release-manager',
            condition: 'until 2027',
            expiresAt: '2027-01-01T00:00:00.000Z',
        })
        expect(rows[1]?.allowed).toBe(false)
    })

    it('summarises a filtered verdict and an unfiltered set in different words', () => {
        expect(
            explainSummary({
                ...explain,
                permission: 'service:deploy',
                allowed: true,
            })
        ).toBe('Allowed for this subject at this scope')
        expect(explainSummary(explain)).toBe('2 allowed · 1 denied · 1 grant')
    })
})

describe('live verdict violations', () => {
    const clientIp = {
        code: 'client_ip_unavailable' as const,
        permission: 'service:deploy',
        grantId: 'g-1',
        dependency: 'trusted_proxy_client_ip',
        detail: 'the client IP is unavailable',
    }
    const missingFact = {
        code: 'missing_request_fact' as const,
        permission: 'service:deploy',
        grantId: null,
        dependency: 'environment_kind',
        detail: 'the environment kind is missing',
    }

    it('collects top-level and decision violations, deduplicating by identity', () => {
        expect(
            liveViolations({
                violations: [clientIp],
                decisions: [
                    { violations: [clientIp] },
                    { violations: [missingFact] },
                    {},
                ],
            })
        ).toEqual([clientIp, missingFact])
    })

    it('defaults missing violation lists to empty instead of inventing entries', () => {
        expect(liveViolations({ decisions: [{}] })).toEqual([])
        expect(
            liveViolations({ violations: undefined, decisions: [] })
        ).toEqual([])
    })

    it('labels each violation code and tones condition-not-met differently', () => {
        expect(violationLabel('client_ip_unavailable')).toBe(
            'Client IP unavailable'
        )
        expect(violationLabel('node_selector_unresolved')).toBe(
            'Node selector unresolved'
        )
        expect(violationLabel('condition_not_met')).toBe('Condition not met')
        expect(violationLabel('unknown_condition')).toBe('Unknown condition')
        expect(violationLabel('missing_request_fact')).toBe(
            'Missing request fact'
        )
        expect(violationTone('client_ip_unavailable')).toBe('fault')
        expect(violationTone('condition_not_met')).toBe('idle')
    })

    it('summarises a violation with its detail, permission and grant', () => {
        expect(violationSummary(clientIp)).toBe(
            'the client IP is unavailable · service:deploy · grant g-1'
        )
        expect(violationSummary(missingFact)).toBe(
            'the environment kind is missing · service:deploy'
        )
        expect(
            violationSummary({
                permission: null,
                grantId: null,
                detail: 'no nodes were resolved',
            })
        ).toBe('no nodes were resolved')
    })

    it('names every condition refusal including client_ip_unavailable', () => {
        expect(conditionRefusalLabel('client_ip_unavailable')).toBe(
            'Client IP unavailable'
        )
        expect(conditionRefusalLabel('missing-request-fact')).toBe(
            'Missing request fact'
        )
        expect(conditionRefusalLabel('unknown-condition')).toBe(
            'Unknown condition'
        )
        expect(conditionRefusalLabel('condition-not-met')).toBe(
            'Condition not met'
        )
        expect(conditionRefusalLabel(null)).toBeNull()
    })

    it('carries condition refusal and violations onto effective rows', () => {
        const rows = effectiveRows({
            subjectId: 'u-1',
            scope: 'project',
            scopeId: 'p-1',
            permission: 'service:deploy',
            allowed: false,
            builtIn: [],
            custom: [],
            permissions: [],
            denied: ['service:deploy'],
            sources: [],
            grants: [],
            decisions: [
                {
                    permission: 'service:deploy',
                    allowed: false,
                    reason: 'condition refused',
                    grantId: 'g-1',
                    expiresAt: null,
                    conditions: ['from 203.0.113.0/24'],
                    conditionRefusal: 'client_ip_unavailable',
                    violations: [clientIp],
                },
            ],
            unattributed: [],
            violations: [clientIp],
        })

        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            permission: 'service:deploy',
            allowed: false,
            conditionRefusal: 'client_ip_unavailable',
            violations: [clientIp],
        })
    })
})

describe('unattributed source labels', () => {
    it('names each source and marks residual simulate group entries as not folded', () => {
        expect(unattributedSourceLabel('group')).toBe('Group grant')
        expect(unattributedSourceLabel('group', 'simulate')).toBe(
            'Group grant (not folded)'
        )
        expect(unattributedSourceLabel('undeclared', 'explain')).toBe(
            'Undeclared capability'
        )
        expect(unattributedSourceLabel('undeclared', 'simulate')).toBe(
            'Undeclared capability'
        )
        expect(unattributedSourceLabel('unresolved-role', 'simulate')).toBe(
            'Missing role'
        )
        expect(unattributedSourceLabel('other-source')).toBe('other-source')
    })
})

describe('grant condition params', () => {
    it('says request facts are evaluated and missing facts refuse', () => {
        expect(GRANT_CONDITION_HINT.ip).toContain('refuses')
        expect(GRANT_CONDITION_HINT.ip).toContain('request IP')
        expect(GRANT_CONDITION_HINT.environment).toContain('refuses')
        expect(GRANT_CONDITION_HINT.environment).toContain('environment kind')
    })

    it('sends the key the evaluator reads for each kind', () => {
        expect(grantConditionParams('owner', { ownerId: ' u-1 ' })).toEqual({
            ownerId: 'u-1',
        })
        expect(
            grantConditionParams('environment', {
                environmentKind: 'production',
            })
        ).toEqual({ kind: 'production' })
        expect(grantConditionParams('ip', { ip: '10.0.0.0/8' })).toEqual({
            ip: '10.0.0.0/8',
        })
    })

    it('converts a time window to notBefore/notAfter and omits blank bounds', () => {
        expect(
            grantConditionParams('time', {
                notBefore: '2027-01-01T00:00:00Z',
                notAfter: '',
            })
        ).toEqual({ notBefore: '2027-01-01T00:00:00.000Z' })
        expect(grantConditionParams('time', {})).toEqual({})
    })

    it('omits an empty parameter instead of sending an empty string', () => {
        expect(grantConditionParams('owner', { ownerId: '  ' })).toEqual({})
        expect(grantConditionParams('ip', { ip: '' })).toEqual({})
        expect(grantConditionParams('cidr', { cidr: '  ' })).toEqual({})
        expect(
            grantConditionParams('ip-range', { ipFrom: '', ipTo: ' ' })
        ).toEqual({})
        expect(grantConditionParams('weekday', { weekdays: [] })).toEqual({})
    })

    it('sends cidr, ip-range and weekday params in the identity shape', () => {
        expect(
            grantConditionParams('cidr', { cidr: ' 198.51.100.0/24 ' })
        ).toEqual({ cidr: '198.51.100.0/24' })
        expect(
            grantConditionParams('ip-range', {
                ipFrom: ' 203.0.113.0 ',
                ipTo: '203.0.113.255',
            })
        ).toEqual({ from: '203.0.113.0', to: '203.0.113.255' })
        expect(
            grantConditionParams('ip-range', { ipFrom: '203.0.113.0' })
        ).toEqual({ from: '203.0.113.0' })
        expect(
            grantConditionParams('weekday', {
                weekdays: [5, 1, 5, 9, -1, 1.5, 0],
            })
        ).toEqual({ days: [0, 1, 5] })
        expect(GRANT_CONDITION_HINT.cidr).toContain('refuses')
        expect(GRANT_CONDITION_HINT['ip-range']).toContain('refuses')
        expect(GRANT_CONDITION_HINT.weekday).toContain('UTC')
        for (const kind of [
            'owner',
            'environment',
            'time',
            'ip',
            'cidr',
            'ip-range',
            'weekday',
        ] as const) {
            expect(GRANT_CONDITION_HINT[kind].length).toBeGreaterThan(0)
            expect(grantConditionParams(kind, {})).toEqual({})
        }
    })
})

describe('localDateTimeToIso', () => {
    it('passes an instant through as ISO and turns blank/invalid input into null', () => {
        expect(localDateTimeToIso('2027-01-01T00:00:00Z')).toBe(
            '2027-01-01T00:00:00.000Z'
        )
        expect(localDateTimeToIso('')).toBeNull()
        expect(localDateTimeToIso('not a date')).toBeNull()
    })
})
