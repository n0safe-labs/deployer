import { describe, expect, it } from 'vitest'

import {
    adoptionProofHint,
    validationOutcomeLabel,
    validationTimelineSummary,
} from './provisioning-model'

describe('provisioning cloud lifecycle model', () => {
    it('names the exact provider label or tag an adoption proof must use', () => {
        expect(adoptionProofHint('hetzner', 'adopt-proof-2026')).toContain(
            'deployer-adopt-proof = adopt-proof-2026'
        )
        expect(adoptionProofHint('digitalocean', 'adopt-proof-2026')).toContain(
            'deployer-adopt-proof:adopt-proof-2026'
        )
        expect(adoptionProofHint('hetzner', '')).toContain('<proof>')
        expect(adoptionProofHint('hetzner', 'x')).toContain(
            'does not modify provider labels'
        )
    })

    it('summarizes validation history honestly, including an empty timeline', () => {
        const rows = [
            {
                id: 'v2',
                accountId: 'a1',
                valid: false,
                detail: 'revoked',
                checkedAt: '2026-12-15T10:05:00.000Z',
                actorId: 'u1',
                createdAt: '2026-12-15T10:05:00.000Z',
            },
            {
                id: 'v1',
                accountId: 'a1',
                valid: true,
                detail: null,
                checkedAt: '2026-12-15T10:00:00.000Z',
                actorId: null,
                createdAt: '2026-12-15T10:00:00.000Z',
            },
        ]
        expect(validationTimelineSummary(rows)).toEqual({
            total: 2,
            valid: 1,
            invalid: 1,
            lastCheckedAt: '2026-12-15T10:05:00.000Z',
        })
        expect(validationTimelineSummary([])).toEqual({
            total: 0,
            valid: 0,
            invalid: 0,
            lastCheckedAt: null,
        })
        expect(validationOutcomeLabel(true)).toBe('Valid')
        expect(validationOutcomeLabel(false)).toBe('Refused')
    })
})
