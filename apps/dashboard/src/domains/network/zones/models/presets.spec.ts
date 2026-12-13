import { describe, expect, it } from 'vitest'

import {
    DMARC_POLICIES,
    SPF_POLICIES,
    VERIFY_DEFAULT_NAME,
    buildPreset,
    dmarcRecord,
    isEmailLike,
    spfRecord,
    type PresetContext,
} from './presets'

function context(over: Partial<PresetContext> = {}): PresetContext {
    return {
        zoneName: 'example.com',
        publicIp: '203.0.113.10',
        spfIncludes: ['_spf.google.com'],
        spfPolicy: '~all',
        dmarcPolicy: 'quarantine',
        dmarcReportTo: '',
        verifyName: '',
        verifyContent: '',
        ...over,
    }
}

describe('presets', () => {
    it('points the apex at the platform address', () => {
        const outcome = buildPreset('platform', context())
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toEqual({
            type: 'A',
            name: '@',
            content: '203.0.113.10',
            ttl: '1',
            proxied: false,
        })
        expect(outcome.summary).toContain('203.0.113.10')
    })

    it('says why the platform preset cannot be built without an address, instead of guessing', () => {
        const outcome = buildPreset('platform', context({ publicIp: null }))
        expect(outcome.ok).toBe(false)
        if (outcome.ok) return
        expect(outcome.reason).toContain('could not be read')
    })

    it('makes www a CNAME to the zone', () => {
        const outcome = buildPreset('www', context())
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toMatchObject({
            type: 'CNAME',
            name: 'www',
            content: 'example.com',
        })
    })

    it('writes SPF with the chosen include and policy', () => {
        expect(
            spfRecord(['_spf.google.com', 'spf.protection.outlook.com'], '-all')
        ).toBe(
            'v=spf1 include:_spf.google.com include:spf.protection.outlook.com -all'
        )
    })

    it('writes SPF with no include as v=spf1 ~all', () => {
        expect(spfRecord([], '~all')).toBe('v=spf1 ~all')
    })

    it('drops an empty include value rather than writing include:', () => {
        expect(spfRecord(['', '  '], '~all')).toBe('v=spf1 ~all')
    })

    it('builds the SPF preset as a TXT at the apex', () => {
        const outcome = buildPreset(
            'spf',
            context({ spfIncludes: [], spfPolicy: '-all' })
        )
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toEqual({
            type: 'TXT',
            name: '@',
            content: 'v=spf1 -all',
            ttl: '1',
            proxied: false,
        })
    })

    it('writes DMARC at _dmarc with the policy', () => {
        const outcome = buildPreset('dmarc', context())
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toMatchObject({
            type: 'TXT',
            name: '_dmarc',
            content: 'v=DMARC1; p=quarantine',
        })
    })

    it('adds the report address only when one is given', () => {
        expect(dmarcRecord('reject', 'dmarc@example.com')).toEqual({
            ok: true,
            text: 'v=DMARC1; p=reject; rua=mailto:dmarc@example.com',
        })
        expect(dmarcRecord('none', '   ')).toEqual({
            ok: true,
            text: 'v=DMARC1; p=none',
        })
    })

    it('rejects a report address that is not an email', () => {
        const built = dmarcRecord('none', 'not an address')
        expect(built.ok).toBe(false)
        if (built.ok) return
        expect(built.reason).toContain('not an email address')
    })

    it('accepts ordinary addresses and refuses a list', () => {
        expect(isEmailLike('dmarc@example.com')).toBe(true)
        expect(isEmailLike('a@b.co')).toBe(true)
        expect(isEmailLike('a@b')).toBe(false)
        expect(isEmailLike('dmarc@example.com, other@example.com')).toBe(false)
    })

    it('uses the default verification name when none is typed', () => {
        const outcome = buildPreset('verification', context())
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toMatchObject({
            type: 'TXT',
            name: VERIFY_DEFAULT_NAME,
            content: '',
        })
    })

    it('keeps the typed verification name and text', () => {
        const outcome = buildPreset(
            'verification',
            context({ verifyName: 'token', verifyContent: 'abc123' })
        )
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.values).toMatchObject({
            name: 'token',
            content: 'abc123',
        })
    })

    it('offers each mail policy once', () => {
        expect(new Set(SPF_POLICIES.map((entry) => entry.value)).size).toBe(
            SPF_POLICIES.length
        )
        expect(new Set(DMARC_POLICIES.map((entry) => entry.value)).size).toBe(
            DMARC_POLICIES.length
        )
    })
})
