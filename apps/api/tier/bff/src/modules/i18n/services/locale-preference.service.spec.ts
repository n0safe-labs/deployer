import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    type Locale,
} from '@deployer/bff-contracts/modules/i18n'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients, ServiceClientRegistry } from '@deployer/shared/server'

import {
    LocalePreferenceService,
    type LocalePreferenceServiceReads,
} from './locale-preference.service'

type Stored = { locale: Locale; updatedAt: string }

function makeService() {
    const rows = new Map<string, Stored>()
    let clock = 0
    vi.stubGlobal(
        'fetch',
        async (input: RequestInfo | URL, init?: RequestInit) => {
            const url =
                typeof input === 'string'
                    ? input
                    : input instanceof URL
                      ? input.toString()
                      : input.url
            const raw =
                input instanceof Request
                    ? await input.clone().text()
                    : typeof init?.body === 'string'
                      ? init.body
                      : ''
            const body = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>)
            const userId = typeof body.userId === 'string' ? body.userId : ''
            if (url.endsWith('/locale-preference/set')) {
                clock += 1
                const locale = body.locale as Locale
                const record: Stored = {
                    locale,
                    updatedAt: `2026-12-10T00:00:0${String(clock)}.000Z`,
                }
                rows.set(userId, record)
                return new Response(JSON.stringify(record), {
                    headers: { 'content-type': 'application/json' },
                })
            }
            const record = rows.get(userId)
            return new Response(
                JSON.stringify(
                    record === undefined
                        ? { locale: null, updatedAt: null }
                        : { locale: record.locale, updatedAt: record.updatedAt }
                ),
                { headers: { 'content-type': 'application/json' } }
            )
        }
    )
    const registry = new ServiceClientRegistry({
        resolveOrigin: () => 'http://identity.test',
    })
    const secret = {
        get: () => Effect.succeed('test-secret'),
        accepted: () => Effect.succeed(['test-secret']),
    }
    const service = new LocalePreferenceService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, LocalePreferenceServiceReads>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ServiceClients, registry),
                Effect.provideService(PlatformSecret, secret)
            )
        )
    return { service, run, rows }
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('LocalePreferenceService.read', () => {
    it('answers the defaults when the user has no row', async () => {
        const { service, run } = makeService()

        const preference = await run(service.read('user-1'))

        expect(preference).toEqual({
            locale: null,
            defaultLocale: DEFAULT_LOCALE,
            supportedLocales: SUPPORTED_LOCALES,
            updatedAt: null,
        })
    })

    it('returns the stored locale after a write', async () => {
        const { service, run } = makeService()

        const written = await run(service.write('user-1', 'de'))
        const preference = await run(service.read('user-1'))

        expect(written.locale).toBe('de')
        expect(written.updatedAt).toBe('2026-12-10T00:00:01.000Z')
        expect(preference).toEqual({
            locale: 'de',
            defaultLocale: DEFAULT_LOCALE,
            supportedLocales: SUPPORTED_LOCALES,
            updatedAt: written.updatedAt,
        })
    })

    it('replaces the row on a second write', async () => {
        const { service, run, rows } = makeService()

        await run(service.write('user-1', 'de'))
        await run(service.write('user-1', 'en'))
        const preference = await run(service.read('user-1'))

        expect(rows.get('user-1')?.locale).toBe('en')
        expect(preference.locale).toBe('en')
        expect(preference.updatedAt).toBe('2026-12-10T00:00:02.000Z')
    })
})

describe('LocalePreferenceService.write', () => {
    it('refuses a locale outside the supported list', async () => {
        const { service, run, rows } = makeService()

        await expect(run(service.write('user-1', 'fr'))).rejects.toMatchObject({
            _tag: 'LocalePreferenceInvalidError',
        })
        expect(rows.size).toBe(0)

        const preference = await run(service.read('user-1'))
        expect(preference.locale).toBeNull()
    })
})

describe('LocalePreferenceService per-user isolation', () => {
    it('keeps two accounts on their own rows', async () => {
        const { service, run } = makeService()

        await run(service.write('user-a', 'de'))
        await run(service.write('user-b', 'en'))

        const first = await run(service.read('user-a'))
        const second = await run(service.read('user-b'))

        expect(first.locale).toBe('de')
        expect(second.locale).toBe('en')
    })
})
