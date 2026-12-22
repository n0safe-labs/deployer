import { describe, expect, it } from 'vitest'

import {
    clientIpFromTrustedProxyHeaders,
    evaluateIpAllowlist,
    ipAllowed,
    MAX_IP_ALLOWLIST_ENTRIES,
    normalizeIpAllowlist,
    parseTrustedProxyHeaders,
    trustedProxyHeadersFromEnv,
} from './ip-allowlist'

describe('normalizeIpAllowlist', () => {
    it('canonicalizes exact addresses to /32 and /128 and keeps CIDRs canonical', () => {
        expect(
            normalizeIpAllowlist([
                '10.1.2.3',
                '10.0.0.0/8',
                '2001:0DB8:0000:0000:0000:0000:0000:0000/32',
                '2001:db8::1',
                '::1',
                '0.0.0.0/0',
                '::/0',
            ])
        ).toEqual({
            ok: true,
            value: [
                '10.1.2.3/32',
                '10.0.0.0/8',
                '2001:db8::/32',
                '2001:db8::1/128',
                '::1/128',
                '0.0.0.0/0',
                '::/0',
            ],
        })
    })

    it('accepts an empty list as no restriction and dedupes preserving first-seen order', () => {
        expect(normalizeIpAllowlist([])).toEqual({ ok: true, value: [] })
        expect(
            normalizeIpAllowlist([
                '10.0.0.0/8',
                '10.1.2.3',
                '10.0.0.0/8',
                '10.1.2.3/32',
                '10.2.3.4',
            ])
        ).toEqual({
            ok: true,
            value: ['10.0.0.0/8', '10.1.2.3/32', '10.2.3.4/32'],
        })
    })

    it('normalizes IPv4-mapped IPv6 and embedded IPv4 forms cleanly', () => {
        expect(
            normalizeIpAllowlist([
                '::ffff:10.1.2.3',
                '::ffff:10.0.0.0/104',
                '::ffff:a00:0/104',
                '2001:db8::192.0.2.1',
            ])
        ).toEqual({
            ok: true,
            value: ['10.1.2.3/32', '10.0.0.0/8', '2001:db8::c000:201/128'],
        })
        expect(normalizeIpAllowlist(['::ffff:0:0/96'])).toEqual({
            ok: true,
            value: ['0.0.0.0/0'],
        })
    })

    it('rejects non-canonical, malformed, host-bits-set and overlong input with a typed code', () => {
        const bad = [
            'not-an-address',
            '10.0.0.01/8',
            '010.0.0.0/8',
            '10.0.0.1/8',
            '10.0.0.0/33',
            '10.0.0.0/-1',
            '10.0.0.0/08',
            '10.0.0.0/',
            '10.0.0.0/8/1',
            '10.0.0.0:80',
            ' 10.0.0.0/8',
            '10.0.0.0/8 ',
            '256.0.0.0/8',
            '2001:db8::1/32',
            '2001:db8::g/128',
            '2001:db8::/129',
            '2001:db8:::1',
            '::1%eth0',
            '[::1]',
            '[::1]:443',
            '',
        ]
        for (const entry of bad) {
            const result = normalizeIpAllowlist([entry])
            expect(result, entry).toMatchObject({
                ok: false,
                code: 'invalid_ip_allowlist',
            })
        }
        expect(normalizeIpAllowlist('10.0.0.0/8')).toMatchObject({
            ok: false,
            code: 'invalid_ip_allowlist',
        })
        expect(normalizeIpAllowlist(null)).toMatchObject({
            ok: false,
            code: 'invalid_ip_allowlist',
        })
        expect(normalizeIpAllowlist([42])).toMatchObject({
            ok: false,
            code: 'invalid_ip_allowlist',
        })
        expect(
            normalizeIpAllowlist(
                Array.from(
                    { length: MAX_IP_ALLOWLIST_ENTRIES + 1 },
                    (_, index) => `10.0.0.${String(index)}`
                )
            )
        ).toMatchObject({ ok: false, code: 'invalid_ip_allowlist' })
    })
})

describe('evaluateIpAllowlist', () => {
    it('allows when the allowlist is empty, even without a client IP', () => {
        expect(evaluateIpAllowlist({ allowlist: [], clientIp: null })).toEqual({
            allowed: true,
        })
        expect(
            evaluateIpAllowlist({ allowlist: [], clientIp: 'not-an-ip' })
        ).toEqual({ allowed: true })
    })

    it('fails closed with client_ip_unavailable when an allowlist has no usable client IP', () => {
        for (const clientIp of [undefined, null, '', '   ', 'garbage']) {
            expect(
                evaluateIpAllowlist({
                    allowlist: ['10.0.0.0/8'],
                    clientIp,
                })
            ).toMatchObject({ allowed: false, code: 'client_ip_unavailable' })
        }
    })

    it('enforces IPv4 mask boundaries, host bit strictness and wrong-family refusal', () => {
        const allowlist = ['10.0.0.0/8', '192.168.1.4/32']
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '10.0.0.0' })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '10.255.255.255' })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '11.0.0.0' })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '192.168.1.4' })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '192.168.1.5' })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '::1' })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
        expect(
            evaluateIpAllowlist({
                allowlist: ['::1/128'],
                clientIp: '10.0.0.1',
            })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
    })

    it('enforces IPv6 prefix boundaries and exact matches', () => {
        const allowlist = ['2001:db8::/32', 'fe80::/10', '::1']
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '2001:db8:ffff::1' })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '2001:db9::1' })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
        expect(evaluateIpAllowlist({ allowlist, clientIp: 'febf::1' })).toEqual(
            { allowed: true }
        )
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: 'fec0::1' })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
        expect(
            evaluateIpAllowlist({ allowlist, clientIp: '0:0:0:0:0:0:0:1' })
        ).toEqual({ allowed: true })
    })

    it('matches IPv4-mapped clients against IPv4 rules', () => {
        expect(
            evaluateIpAllowlist({
                allowlist: ['10.0.0.0/8'],
                clientIp: '::ffff:10.1.2.3',
            })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({
                allowlist: ['::ffff:10.0.0.0/104'],
                clientIp: '10.1.2.3',
            })
        ).toEqual({ allowed: true })
        expect(
            evaluateIpAllowlist({
                allowlist: ['10.0.0.0/8'],
                clientIp: '::ffff:11.1.2.3',
            })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
    })

    it('treats malformed stored rules as non-matching rather than widening access', () => {
        expect(
            evaluateIpAllowlist({
                allowlist: ['not-an-ip', '10.0.0.1/8'],
                clientIp: '10.0.0.1',
            })
        ).toMatchObject({ allowed: false, code: 'ip_not_allowed' })
    })
})

describe('ipAllowed', () => {
    it('uses the same parser for IPv4 and IPv6 exact addresses and CIDRs', () => {
        expect(ipAllowed('10.1.2.3', ['10.1.2.3'])).toBe(true)
        expect(ipAllowed('10.1.2.3', ['10.0.0.0/8'])).toBe(true)
        expect(ipAllowed('2001:db8::1', ['2001:db8::/32'])).toBe(true)
        expect(ipAllowed('::ffff:10.1.2.3', ['10.0.0.0/8'])).toBe(true)
        expect(ipAllowed('192.168.1.1', ['10.0.0.0/8'])).toBe(false)
        expect(ipAllowed('10.1.2.3', ['::1'])).toBe(false)
    })

    it('treats malformed addresses and entries as no match', () => {
        expect(ipAllowed('10.1.2.3', ['10.0.0.0/99'])).toBe(false)
        expect(ipAllowed('10.1.2.3', ['10.0.0.1/8'])).toBe(false)
        expect(ipAllowed('10.1.2.3', ['not-an-address'])).toBe(false)
        expect(ipAllowed('not-an-address', ['0.0.0.0/0'])).toBe(false)
    })
})

describe('trusted proxy client IP extraction', () => {
    it('trusts no header by default and ignores unconfigured headers', () => {
        expect(parseTrustedProxyHeaders(undefined)).toEqual([])
        expect(trustedProxyHeadersFromEnv({})).toEqual([])
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({ 'x-forwarded-for': '10.1.2.3' }),
                []
            )
        ).toBeNull()
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({ 'x-forwarded-for': '10.1.2.3' }),
                undefined
            )
        ).toBeNull()
    })

    it('parses configured header names and reads x-forwarded-for leftmost entry', () => {
        expect(
            parseTrustedProxyHeaders(' X-Forwarded-For, x-real-ip , bad header')
        ).toEqual(['x-forwarded-for', 'x-real-ip'])
        expect(
            trustedProxyHeadersFromEnv({
                API_KEY_TRUSTED_PROXY_HEADERS: 'x-forwarded-for',
            })
        ).toEqual(['x-forwarded-for'])
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({
                    'x-forwarded-for': '2001:0DB8::1, 10.0.0.2',
                }),
                ['x-forwarded-for']
            )
        ).toBe('2001:db8::1')
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({ 'x-real-ip': '::ffff:10.1.2.3' }),
                'x-real-ip'
            )
        ).toBe('10.1.2.3')
    })

    it('fails closed on malformed, empty, list-valued or port-bearing trusted headers', () => {
        for (const value of [
            '',
            'not-an-ip',
            '10.0.0.1:443',
            '10.0.0.01',
            'unknown, 10.0.0.1',
        ]) {
            expect(
                clientIpFromTrustedProxyHeaders(
                    new Headers({ 'x-forwarded-for': value }),
                    ['x-forwarded-for']
                ),
                value
            ).toBeNull()
        }
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({ 'x-real-ip': '10.0.0.1, 10.0.0.2' }),
                ['x-real-ip']
            )
        ).toBeNull()
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({ 'x-forwarded-for': '10.0.0.1' }),
                ['x-real-ip', 'x-forwarded-for']
            )
        ).toBe('10.0.0.1')
        expect(
            clientIpFromTrustedProxyHeaders(
                new Headers({
                    'x-real-ip': 'garbage',
                    'x-forwarded-for': '10.0.0.1',
                }),
                ['x-real-ip', 'x-forwarded-for']
            )
        ).toBeNull()
    })
})
