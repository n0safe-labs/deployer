import { describe, expect, it } from 'vitest'

import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
    blockedAddress,
    pinnedAddressLookup,
    resolveNotificationTarget,
} from './ssrf'

const resolvesTo =
    (...addresses: string[]) =>
    () =>
        Promise.resolve(
            addresses.map((address) => ({
                address,
                family: address.includes(':') ? 6 : 4,
            }))
        )

const refused = async (
    url: string,
    resolve?: () => Promise<{ address: string; family: number }[]>
) => {
    await expect(
        assertSafeNotificationUrl(url, resolve === undefined ? {} : { resolve })
    ).rejects.toBeInstanceOf(UnsafeNotificationTarget)
}

describe('blockedAddress', () => {
    it('refuses IPv4-mapped IPv6 in dotted and normalized hex form', () => {
        expect(blockedAddress('::ffff:127.0.0.1')).toBe(true)
        expect(blockedAddress('::ffff:7f00:1')).toBe(true)
        expect(blockedAddress('::ffff:10.0.0.7')).toBe(true)
        expect(blockedAddress('::ffff:a9fe:a9fe')).toBe(true)
    })

    it('refuses an undecodable ::ffff: prefix', () => {
        expect(blockedAddress('::ffff:0:0:0:0:1')).toBe(true)
    })

    it('refuses NAT64 and 6to4 prefixes that can embed private IPv4', () => {
        expect(blockedAddress('64:ff9b::7f00:1')).toBe(true)
        expect(blockedAddress('64:ff9b::a9fe:a9fe')).toBe(true)
        expect(blockedAddress('2002:7f00:1::')).toBe(true)
    })

    it('accepts a public IPv6 literal', () => {
        expect(blockedAddress('2606:4700::1111')).toBe(false)
    })

    it('keeps the existing IPv6 refusals', () => {
        for (const address of ['::', '::1', 'fc00::1', 'fe80::1', 'ff02::1'])
            expect(blockedAddress(address)).toBe(true)
    })
})

describe('assertSafeNotificationUrl', () => {
    it('accepts a public https URL', async () => {
        await expect(
            assertSafeNotificationUrl('https://hooks.slack.com/services/x', {
                resolve: resolvesTo('93.184.216.34'),
            })
        ).resolves.toBeInstanceOf(URL)
    })

    it('refuses http unless explicitly allowed', async () => {
        await refused(
            'http://hooks.slack.com/services/x',
            resolvesTo('93.184.216.34')
        )
        await expect(
            assertSafeNotificationUrl('http://127.0.0.1:8080/x', {
                resolve: resolvesTo('127.0.0.1'),
            })
        ).rejects.toBeInstanceOf(UnsafeNotificationTarget)
    })

    it('refuses loopback, metadata and mesh literals', async () => {
        for (const host of [
            '127.0.0.1',
            '169.254.169.254',
            '10.42.0.7',
            '100.64.0.1',
            '[::1]',
        ])
            await refused(`https://${host}/hook`)
    })

    it('refuses a name that resolves to private space', async () => {
        await refused('https://notify.example.com/hook', resolvesTo('10.0.0.5'))
    })

    it('refuses when ANY answer is private (mixed records)', async () => {
        await refused(
            'https://notify.example.com/hook',
            resolvesTo('93.184.216.34', '192.168.1.10')
        )
    })

    it('refuses IPv4-mapped IPv6 loopback', async () => {
        await refused(
            'https://notify.example.com/hook',
            resolvesTo('::ffff:127.0.0.1')
        )
        await refused(
            'https://notify.example.com/hook',
            resolvesTo('::ffff:7f00:1')
        )
    })

    it('refuses IPv4-mapped IPv6 literals in both spellings', async () => {
        await refused('https://[::ffff:127.0.0.1]/x')
        await refused('https://[::ffff:7f00:1]/x')
        await refused('https://[::ffff:10.0.0.7]/x')
        await refused('https://[::ffff:a9fe:a9fe]/x')
    })

    it('still accepts a public IPv6 HTTPS URL', async () => {
        await expect(
            assertSafeNotificationUrl('https://[2606:4700::1111]/x')
        ).resolves.toBeInstanceOf(URL)
    })

    it('refuses local names and credentials in the URL', async () => {
        await refused('https://localhost:3000/hook')
        await refused(
            'https://user:pass@hooks.slack.com/services/x',
            resolvesTo('93.184.216.34')
        )
    })

    it('refuses an unresolvable host', async () => {
        await refused('https://does-not-exist.invalid/hook', () =>
            Promise.reject(new Error('ENOTFOUND'))
        )
    })
})

describe('resolveNotificationTarget + pinnedAddressLookup', () => {
    it('captures every address the guard approved', async () => {
        const target = await resolveNotificationTarget(
            'https://hooks.example.com/hook',
            { resolve: resolvesTo('93.184.216.34', '2606:2800::1') }
        )

        expect(target.url.toString()).toBe('https://hooks.example.com/hook')
        expect(target.addresses).toEqual([
            { address: '93.184.216.34', family: 4 },
            { address: '2606:2800::1', family: 6 },
        ])
    })

    it('pins a literal address without a DNS answer', async () => {
        const target = await resolveNotificationTarget(
            'https://93.184.216.34/hook'
        )
        expect(target.addresses).toEqual([
            { address: '93.184.216.34', family: 4 },
        ])
    })

    it('pins only the checked address when the resolver would answer differently later', async () => {
        let answers = [{ address: '93.184.216.34', family: 4 }]
        const target = await resolveNotificationTarget(
            'https://hooks.example.com/hook',
            { resolve: () => Promise.resolve(answers) }
        )

        // A hostile DNS server swaps the answer after the check: the pinned lookup
        // can only ever return the address the guard accepted.
        answers = [{ address: '10.0.0.5', family: 4 }]
        const lookup = pinnedAddressLookup(target.addresses)
        const returned = await new Promise<unknown>((resolve, reject) => {
            lookup('hooks.example.com', { all: true }, (error, value) => {
                if (error !== null) reject(error)
                else resolve(value)
            })
        })

        expect(returned).toEqual([{ address: '93.184.216.34', family: 4 }])
    })

    it('selects one approved address per requested family, never a new one', async () => {
        const lookup = pinnedAddressLookup([
            { address: '93.184.216.34', family: 4 },
            { address: '2606:2800::1', family: 6 },
        ])
        const returned = await new Promise<unknown>((resolve, reject) => {
            lookup(
                'hooks.example.com',
                { all: true, family: 6 },
                (error, value) => {
                    if (error !== null) reject(error)
                    else resolve(value)
                }
            )
        })

        expect(returned).toEqual([{ address: '2606:2800::1', family: 6 }])
    })

    it('refuses a mixed public/private record before pinning anything', async () => {
        await expect(
            resolveNotificationTarget('https://hooks.example.com/hook', {
                resolve: resolvesTo('93.184.216.34', '10.0.0.5'),
            })
        ).rejects.toBeInstanceOf(UnsafeNotificationTarget)
    })

    it('refuses the normalized mapped-loopback literal before pinning', async () => {
        await expect(
            resolveNotificationTarget('https://[::ffff:7f00:1]/hook')
        ).rejects.toBeInstanceOf(UnsafeNotificationTarget)
    })
})
