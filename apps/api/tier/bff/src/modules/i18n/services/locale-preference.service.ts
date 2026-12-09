import { Context, Effect } from 'effect'

import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    isLocale,
    type LocalePreference,
    type LocalePreferenceUpdated,
} from '@deployer/bff-contracts/modules/i18n'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { LocalePreferenceInvalidError } from '../i18n.errors'
import { LocalePreferenceRepository } from '../repositories/locale-preference.repository'

/**
 * The caller's language preference.
 *
 * ── WHY THE SERVICE OWNS THE DEFAULTS ───────────────────────────────────────
 * The screen must render the same defaults the server would use, without a second
 * source for them: a stored row yields its locale, and no row yields `null` plus
 * the contact's own `defaultLocale`/`supportedLocales`. The dashboard never invents
 * "en" locally and then discovers the server chose otherwise.
 *
 * ── WHY THE SERVICE RE-VALIDATES ────────────────────────────────────────────
 * The contract enum already refuses an unknown locale at the HTTP boundary. This
 * guard exists for the next caller (a console action, a script, a future BFF
 * procedure): the list is a product rule and it lives here, not only in a route
 * definition. A refused write never touches the repository.
 *
 * The user id is an argument, not a request field: the controller is the only place
 * a session exists and it passes its own id.
 */

export type LocalePreferenceServiceReads =
    LocalePreferenceRepository | DatabasePort

export type LocalePreferenceServiceShape = {
    readonly read: (
        userId: string
    ) => Effect.Effect<LocalePreference, unknown, LocalePreferenceServiceReads>
    /** Refuses a locale outside `SUPPORTED_LOCALES` with `LocalePreferenceInvalidError`. */
    readonly write: (
        userId: string,
        locale: string
    ) => Effect.Effect<
        LocalePreferenceUpdated,
        unknown,
        LocalePreferenceServiceReads
    >
}

class LocalePreferenceServiceImpl implements LocalePreferenceServiceShape {
    read(userId: string): ReturnType<LocalePreferenceServiceShape['read']> {
        return Effect.gen(function* () {
            const repository = yield* LocalePreferenceRepository
            const record = yield* repository.findByUserId(userId)
            return {
                locale: record?.locale ?? null,
                defaultLocale: DEFAULT_LOCALE,
                supportedLocales: SUPPORTED_LOCALES,
                updatedAt: record?.updatedAt ?? null,
            } satisfies LocalePreference
        })
    }

    write(
        userId: string,
        locale: string
    ): ReturnType<LocalePreferenceServiceShape['write']> {
        return Effect.gen(function* () {
            if (!isLocale(locale)) {
                return yield* new LocalePreferenceInvalidError({ locale })
            }
            const repository = yield* LocalePreferenceRepository
            const record = yield* repository.upsert(userId, locale)
            return {
                locale: record.locale,
                updatedAt: record.updatedAt,
            } satisfies LocalePreferenceUpdated
        })
    }
}

export class LocalePreferenceService extends Context.Service<
    LocalePreferenceService,
    LocalePreferenceServiceShape
>()('bff/LocalePreferenceService') {
    static readonly live = LocalePreferenceServiceImpl
}
