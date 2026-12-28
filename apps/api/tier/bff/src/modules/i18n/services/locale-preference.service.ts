import { Context, Effect } from 'effect'

import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    isLocale,
    type LocalePreference,
    type LocalePreferenceUpdated,
} from '@deployer/bff-contracts/modules/i18n'
import { identityInternalContract } from '@deployer/identity-contracts'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { LocalePreferenceInvalidError } from '../i18n.errors'

/**
 * The caller's language preference, read and stored by identity.
 *
 * Identity owns `user_locale_preferences`; the BFF asks its internal contract as the
 * system actor `svc-bff` and projects the stored row into the screen contract with the
 * server-side defaults. A missing row is `null`, never an invented locale.
 */
export type LocalePreferenceServiceReads = ServiceClients | PlatformSecret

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
            const clients = yield* ServiceClients
            const token = yield* identityInternalToken({ source: 'svc-bff' })
            const record = yield* clients
                .systemActorEffectFor(
                    'identity',
                    identityInternalContract,
                    token
                )
                .getLocalePreference({ userId })
            return {
                locale: record.locale,
                defaultLocale: DEFAULT_LOCALE,
                supportedLocales: SUPPORTED_LOCALES,
                updatedAt: record.updatedAt,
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
            const clients = yield* ServiceClients
            const token = yield* identityInternalToken({ source: 'svc-bff' })
            const record = yield* clients
                .systemActorEffectFor(
                    'identity',
                    identityInternalContract,
                    token
                )
                .setLocalePreference({ userId, locale })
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
