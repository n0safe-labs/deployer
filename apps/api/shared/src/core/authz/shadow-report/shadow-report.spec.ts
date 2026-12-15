import { afterEach, describe, expect, it } from 'vitest'

import type { DecisionEvent } from '@deployer/nest-effect/authz'

import { authzFromEnv } from '../access-policy/access-policy'

import {
    formatShadowReport,
    recordShadowDecision,
    resetShadowReport,
    shadowAreaReport,
    shadowExitCriteria,
    shadowReport,
} from './shadow-report'

const event = (overrides: Partial<DecisionEvent> = {}): DecisionEvent => ({
    decision: {
        allowed: false,
        reason: 'not granted in this scope',
        permission: 'user:delete',
        scope: { kind: 'platform' },
    },
    actor: { id: 'u-1', role: 'admin' },
    mode: 'shadow',
    enforced: false,
    undeclared: false,
    ...overrides,
})

describe('shadow disagreement report', () => {
    afterEach(() => {
        resetShadowReport()
        delete process.env.AUTHZ_MODE
    })

    it('is null until a shadow decision is recorded', () => {
        expect(shadowReport()).toBeNull()
        expect(formatShadowReport(null)).toBe('')
    })

    it('counts an allowed decision without calling it a disagreement', () => {
        recordShadowDecision(
            event({
                decision: {
                    allowed: true,
                    reason: 'granted by role admin',
                    permission: 'user:list',
                    scope: { kind: 'platform' },
                },
            })
        )

        expect(shadowReport()).toMatchObject({
            decisions: 1,
            disagreements: 0,
            undeclared: 0,
        })
    })

    it('records an authenticated would-deny, by area and reason', () => {
        recordShadowDecision(event())
        recordShadowDecision(event())

        const report = shadowReport()
        expect(report).toMatchObject({
            decisions: 2,
            disagreements: 2,
            areas: {
                user: {
                    decisions: 2,
                    disagreements: 2,
                    reasons: { 'not granted in this scope': 2 },
                },
            },
        })
        expect(report?.samples).toHaveLength(2)
        expect(report?.samples[0]).toMatchObject({
            permission: 'user:delete',
            actorId: 'u-1',
            scope: { kind: 'platform' },
        })
    })

    it('does not call an anonymous refusal a disagreement: the legacy route refused it too', () => {
        recordShadowDecision(event({ actor: null }))

        expect(shadowReport()).toMatchObject({
            decisions: 1,
            disagreements: 0,
        })
        expect(shadowReport()?.samples).toEqual([])
    })

    it('counts an undeclared procedure separately', () => {
        recordShadowDecision(event({ undeclared: true, actor: null }))

        expect(shadowReport()).toMatchObject({
            undeclared: 1,
            disagreements: 0,
        })
        expect(shadowReport()?.areas.user?.undeclared).toBe(1)
    })

    it('ignores enforce and off decisions', () => {
        recordShadowDecision(event({ mode: 'enforce' }))
        recordShadowDecision(event({ mode: 'off' }))

        expect(shadowReport()).toBeNull()
    })

    it('formats one line per area that has something to explain', () => {
        recordShadowDecision(event())
        recordShadowDecision(
            event({
                decision: {
                    allowed: false,
                    reason: 'no grant in this scope',
                    permission: 'cluster:operate',
                    scope: { kind: 'platform' },
                },
            })
        )
        recordShadowDecision(
            event({
                decision: {
                    allowed: true,
                    reason: 'granted',
                    permission: 'user:list',
                    scope: { kind: 'platform' },
                },
            })
        )

        const text = formatShadowReport(shadowReport())
        expect(text).toContain('2 would-denies')
        expect(text).toContain('user: ')
        expect(text).toContain('cluster: ')
        expect(text).not.toContain('user:list')
    })

    it('is fed by the policy the services actually install', () => {
        process.env.AUTHZ_MODE = 'shadow'
        const options = authzFromEnv()

        options?.onDecision?.(event())

        expect(shadowReport()).toMatchObject({ disagreements: 1 })
    })
})

describe('shadow exit criteria (SEC-082)', () => {
    afterEach(() => {
        resetShadowReport()
    })

    it('refuses to flip an area that saw no decision at all', () => {
        expect(shadowExitCriteria('user', null)).toEqual({
            area: 'user',
            ready: false,
            reasons: ['no shadow decision recorded for this area'],
        })
    })

    it('is not ready while the area still has a would-deny', () => {
        recordShadowDecision(event())

        expect(shadowAreaReport('user')).toMatchObject({ disagreements: 1 })
        expect(shadowExitCriteria('user')).toEqual({
            area: 'user',
            ready: false,
            reasons: ['1 would-deny'],
        })
    })

    it('names undeclared calls as a separate reason', () => {
        recordShadowDecision(event({ undeclared: true, actor: null }))

        expect(shadowExitCriteria('user').reasons).toEqual([
            '1 undeclared procedure calls',
        ])
    })

    it('is ready when every decision is allowed and declared', () => {
        recordShadowDecision(
            event({
                decision: {
                    allowed: true,
                    reason: 'granted by role admin',
                    permission: 'user:list',
                    scope: { kind: 'platform' },
                },
            })
        )

        expect(shadowExitCriteria('user')).toEqual({
            area: 'user',
            ready: true,
            reasons: [],
        })
    })
})
