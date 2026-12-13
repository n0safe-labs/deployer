import { describe, expect, it } from 'vitest'

import type { NetworkDnsRecord } from '@deployer/bff-contracts'

import {
    contentError,
    domainValidationError,
    editBody,
    isHostname,
    isIpv4,
    isIpv6,
    planAdoption,
    sameContent,
    ttlLabel,
} from './records'

const record = (
    overrides: Partial<NetworkDnsRecord> = {}
): NetworkDnsRecord => ({
    id: 'r1',
    type: 'CNAME',
    name: 'apps.example.com',
    content: 'tunnel.cfargotunnel.com',
    ttl: 1,
    proxied: true,
    editable: true,
    ...overrides,
})

describe('contentError', () => {
    it('accepts a plausible value for each type', () => {
        expect(contentError('A', '203.0.113.10')).toBeUndefined()
        expect(contentError('AAAA', '2001:db8::1')).toBeUndefined()
        expect(contentError('CNAME', 'tunnel.example.com')).toBeUndefined()
        expect(contentError('TXT', 'v=spf1 -all')).toBeUndefined()
    })

    it('says what is expected when the value is wrong', () => {
        expect(contentError('A', '203.0.113')).toContain('IPv4')
        expect(contentError('A', '999.0.0.1')).toContain('IPv4')
        expect(contentError('AAAA', '10.0.0.1')).toContain('IPv6')
        expect(contentError('CNAME', 'https://example.com')).toContain(
            'hostname'
        )
        expect(contentError('CNAME', 'two words')).toContain('no spaces')
        expect(contentError('TXT', '   ')).toContain('Enter a value')
    })
})

describe('isIpv4', () => {
    it('takes four octets from 0 to 255 without leading zeros', () => {
        expect(isIpv4('0.0.0.0')).toBe(true)
        expect(isIpv4('255.255.255.255')).toBe(true)
        expect(isIpv4('256.1.1.1')).toBe(false)
        expect(isIpv4('1.2.3')).toBe(false)
        expect(isIpv4('1.2.3.4.5')).toBe(false)
        expect(isIpv4('01.2.3.4')).toBe(false)
        expect(isIpv4('1.2.3.')).toBe(false)
    })
})

describe('isIpv6', () => {
    it('accepts full, compressed and mapped forms', () => {
        expect(isIpv6('2001:db8:0:0:0:0:0:1')).toBe(true)
        expect(isIpv6('2001:db8::1')).toBe(true)
        expect(isIpv6('::')).toBe(true)
        expect(isIpv6('::1')).toBe(true)
        expect(isIpv6('::ffff:203.0.113.4')).toBe(true)
        expect(isIpv6('1:2:3:4:5:6:7::')).toBe(true)
    })

    it('rejects the shapes that only look like one', () => {
        expect(isIpv6('1:2:3:4:5:6:7')).toBe(false)
        expect(isIpv6('1:2:3:4:5:6:7:8:9')).toBe(false)
        expect(isIpv6('1::2::3')).toBe(false)
        expect(isIpv6(':::')).toBe(false)
        expect(isIpv6('12345::1')).toBe(false)
        expect(isIpv6('10.0.0.1')).toBe(false)
        expect(isIpv6('g::1')).toBe(false)
        expect(isIpv6('1:1.2.3.4::')).toBe(false)
    })
})

describe('isHostname', () => {
    it('accepts dotted labels and rejects the rest', () => {
        expect(isHostname('tunnel.example.com')).toBe(true)
        expect(isHostname('a')).toBe(true)
        expect(isHostname('_dmarc.example.com')).toBe(true)
        expect(isHostname('example.com.')).toBe(true)
        expect(isHostname('-bad.example.com')).toBe(false)
        expect(isHostname('bad-.example.com')).toBe(false)
        expect(isHostname('a..b')).toBe(false)
        expect(isHostname('a'.repeat(64) + '.com')).toBe(false)
        expect(isHostname('')).toBe(false)
    })
})

describe('contentError, stricter cases', () => {
    it('keeps an address out of a CNAME and a hostname out of an A record', () => {
        expect(contentError('CNAME', '203.0.113.10')).toContain(
            'not an address'
        )
        expect(contentError('A', 'example.com')).toContain('IPv4')
    })

    it('limits a TXT record to 2048 characters', () => {
        expect(contentError('TXT', 'x'.repeat(2048))).toBeUndefined()
        expect(contentError('TXT', 'x'.repeat(2049))).toContain('2048')
    })
})

describe('domainValidationError', () => {
    it('accepts a lowercase domain and rejects the rest', () => {
        expect(domainValidationError('apps.example.com')).toBeUndefined()
        expect(domainValidationError('')).toContain('Enter')
        expect(domainValidationError('Apps.Example.com')).toContain('lowercase')
        expect(domainValidationError('localhost')).toContain('lowercase')
    })
})

describe('sameContent', () => {
    it('ignores case, spaces and a trailing dot', () => {
        expect(sameContent('Example.com.', ' example.com ')).toBe(true)
        expect(sameContent('a.example.com', 'b.example.com')).toBe(false)
    })
})

describe('editBody', () => {
    it('keeps type, name and content of the stored record', () => {
        expect(editBody(record(), { ttl: 300 })).toEqual({
            type: 'CNAME',
            name: 'apps.example.com',
            content: 'tunnel.cfargotunnel.com',
            ttl: 300,
            proxied: true,
        })
    })

    it('sends no ttl for an automatic one and no proxy flag for TXT', () => {
        expect(editBody(record({ type: 'TXT', proxied: null }), {})).toEqual({
            type: 'TXT',
            name: 'apps.example.com',
            content: 'tunnel.cfargotunnel.com',
        })
    })

    it('refuses to write a record whose type is read only', () => {
        expect(editBody(record({ type: 'MX', editable: false }), {})).toBeNull()
    })
})

describe('planAdoption', () => {
    const planned = {
        name: 'apps.example.com',
        type: 'CNAME' as const,
        contents: ['tunnel.cfargotunnel.com'],
    }

    it('creates when the name answers nothing', () => {
        const plan = planAdoption(planned, [])
        expect(plan.mode).toBe('create')
        expect(plan.steps).toEqual([
            {
                kind: 'create',
                type: 'CNAME',
                name: 'apps.example.com',
                content: 'tunnel.cfargotunnel.com',
            },
        ])
    })

    it('writes nothing when the zone already answers the planned value', () => {
        const plan = planAdoption(planned, [record()])
        expect(plan.mode).toBe('match')
        expect(plan.steps).toEqual([])
        expect(plan.kept).toHaveLength(1)
    })

    it('reuses the existing record in place when it answers something else', () => {
        const plan = planAdoption(planned, [
            record({ id: 'old', content: 'elsewhere.example.com', ttl: 120 }),
        ])
        expect(plan.mode).toBe('conflict')
        expect(plan.steps).toEqual([
            {
                kind: 'update',
                id: 'old',
                type: 'CNAME',
                name: 'apps.example.com',
                content: 'tunnel.cfargotunnel.com',
                ttl: 120,
                proxied: true,
            },
        ])
    })

    it('never touches a record of another type', () => {
        const mx = record({ id: 'mx', type: 'MX', editable: false })
        const plan = planAdoption(planned, [mx])
        expect(plan.steps.map((step) => step.kind)).toEqual(['create'])
        expect(plan.kept).toEqual([mx])
    })
})

describe('ttlLabel', () => {
    it('speaks in words', () => {
        expect(ttlLabel(1)).toBe('Automatic')
        expect(ttlLabel(300)).toBe('5 min')
        expect(ttlLabel(3600)).toBe('1 h')
        expect(ttlLabel(7200)).toBe('2 h')
        expect(ttlLabel(86400)).toBe('1 day')
        expect(ttlLabel(172800)).toBe('2 days')
        expect(ttlLabel(90)).toBe('90 s')
    })
})
