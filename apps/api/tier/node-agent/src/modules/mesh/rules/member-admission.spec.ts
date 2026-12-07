import { describe, expect, it } from 'vitest'

import {
    DEFAULT_OPERATOR_SCOPE,
    admissionActive,
    admissionExpired,
    normalizeScope,
    scopeAllows,
} from './admission'

const operator = (
    overrides: {
        expiresAt?: number | null
        scope?: readonly string[]
    } = {}
) => ({
    kind: 'operator' as const,
    scope: overrides.scope ?? ['mesh', 'console'],
    expiresAt: overrides.expiresAt ?? 2_000,
})

describe('admission expiry', () => {
    it('keeps an operator until its deadline and drops it from then on', () => {
        expect(admissionActive(operator(), 1_999)).toBe(true)
        expect(admissionActive(operator(), 2_000)).toBe(false)
        expect(admissionExpired(operator(), 2_000)).toBe(true)
    })

    it('never expires a member that predates admissions, and honours an explicit deadline', () => {
        expect(admissionActive({ ...operator(), kind: 'node' }, 10)).toBe(true)
        // An explicit `expiresAt` applies to any kind; a node admission normally carries none.
        expect(
            admissionExpired({ kind: 'node', scope: [], expiresAt: 5 }, 10)
        ).toBe(true)
        // A node admission with no expiry (the default) is a full member.
        expect(
            admissionExpired({ kind: 'node', scope: [], expiresAt: null }, 10)
        ).toBe(false)
        expect(admissionActive(undefined, 10)).toBe(true)
    })
})

describe('admission scope', () => {
    it('lets a guest reach only the resources it was given, and the mesh when scoped', () => {
        const guest = operator({ scope: ['console'] })
        expect(scopeAllows(guest, 'console')).toBe(true)
        expect(scopeAllows(guest, 'lane:private')).toBe(false)

        expect(scopeAllows(operator({ scope: ['mesh'] }), 'lane:private')).toBe(
            true
        )
    })

    it('never scopes a node: it runs swarm work and needs everything', () => {
        expect(
            scopeAllows(
                { kind: 'node', scope: [], expiresAt: null },
                'port:5432'
            )
        ).toBe(true)
    })

    it('treats a member without an admission as a full node', () => {
        expect(scopeAllows(undefined, 'port:5432')).toBe(true)
    })

    it('defaults a guest to the private lane and the console, de-duplicated and stable', () => {
        expect(normalizeScope(DEFAULT_OPERATOR_SCOPE)).toEqual([
            'console',
            'lane:private',
            'mesh',
        ])
        expect(normalizeScope(['console', 'console', 'mesh'])).toEqual([
            'console',
            'mesh',
        ])
    })
})
