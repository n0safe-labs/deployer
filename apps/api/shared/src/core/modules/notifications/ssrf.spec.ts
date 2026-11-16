import { describe, expect, it } from 'vitest'

import { UnsafeNotificationTarget, assertSafeNotificationUrl } from './ssrf'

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
