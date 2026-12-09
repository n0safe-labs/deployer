import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    type Locale,
} from '@deployer/bff-contracts/modules/i18n'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    LocalePreferenceRepository,
    type LocalePreferenceRecord,
    type LocalePreferenceRepositoryShape,
} from '../repositories/locale-preference.repository'

import {
    LocalePreferenceService,
    type LocalePreferenceServiceReads,
} from './locale-preference.service'

/**
 * An in-memory store with the same keying as the SQL: one record per user id, an
 * upsert replaces it. That makes "per-user isolation" a real property of the
 * service call, not an assumption about the fake.
 */
function makeRepository() {
    const rows = new Map<string, LocalePreferenceRecord>()
    let clock = 0
    const upsert = vi.fn((userId: string, locale: Locale) => {
        clock += 1
        const record: LocalePreferenceRecord = {
            userId,
            locale,
            updatedAt: `2026-12-10T00:00:0${String(clock)}.000Z`,
        }
        rows.set(userId, record)
        return Effect.succeed(record)
    })
    const findByUserId = vi.fn((userId: string) =>
        Effect.succeed(rows.get(userId) ?? null)
    )
    const repository: LocalePreferenceRepositoryShape = {
        findByUserId,
        upsert,
    }
    return { repository, findByUserId, upsert }
}

function makeService(repository: LocalePreferenceRepositoryShape) {
    const service = new LocalePreferenceService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, LocalePreferenceServiceReads>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    LocalePreferenceRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { service, run }
}

describe('LocalePreferenceService.read', () => {
    it('answers the defaults when the user has no row', async () => {
        const { repository } = makeRepository()
        const { service, run } = makeService(repository)

        const preference = await run(service.read('user-1'))

        expect(preference).toEqual({
            locale: null,
            defaultLocale: DEFAULT_LOCALE,
            supportedLocales: SUPPORTED_LOCALES,
            updatedAt: null,
        })
    })

    it('returns the stored locale after a write', async () => {
        const { repository } = makeRepository()
        const { service, run } = makeService(repository)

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
        const { repository, upsert } = makeRepository()
        const { service, run } = makeService(repository)

        await run(service.write('user-1', 'de'))
        await run(service.write('user-1', 'en'))
        const preference = await run(service.read('user-1'))

        expect(upsert).toHaveBeenCalledTimes(2)
        expect(preference.locale).toBe('en')
        expect(preference.updatedAt).toBe('2026-12-10T00:00:02.000Z')
    })
})

describe('LocalePreferenceService.write', () => {
    it('refuses a locale outside the supported list', async () => {
        const { repository, upsert } = makeRepository()
        const { service, run } = makeService(repository)

        await expect(run(service.write('user-1', 'fr'))).rejects.toMatchObject({
            _tag: 'LocalePreferenceInvalidError',
        })
        expect(upsert).not.toHaveBeenCalled()

        const preference = await run(service.read('user-1'))
        expect(preference.locale).toBeNull()
    })
})

describe('LocalePreferenceService per-user isolation', () => {
    it('keeps two accounts on their own rows', async () => {
        const { repository, upsert } = makeRepository()
        const { service, run } = makeService(repository)

        await run(service.write('user-a', 'de'))
        await run(service.write('user-b', 'en'))

        expect(upsert).toHaveBeenNthCalledWith(1, 'user-a', 'de')
        expect(upsert).toHaveBeenNthCalledWith(2, 'user-b', 'en')

        const first = await run(service.read('user-a'))
        const second = await run(service.read('user-b'))

        expect(first.locale).toBe('de')
        expect(second.locale).toBe('en')
    })
})
