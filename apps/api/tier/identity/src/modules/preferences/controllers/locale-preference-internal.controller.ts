import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { LocalePreferenceRepository } from '../repositories/locale-preference.repository'

const DELEGATED_REASON =
    'identity owns user_locale_preferences; the BFF verified its caller and delegates locale preference reads and writes'

@Controller()
export class LocalePreferenceInternalController {
    @Implement(identityInternalContract.getLocalePreference)
    getLocalePreference() {
        return procedure(identityInternalContract.getLocalePreference)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* LocalePreferenceRepository
                const record = yield* repository.findByUserId(input.userId)
                return record === null
                    ? { locale: null, updatedAt: null }
                    : { locale: record.locale, updatedAt: record.updatedAt }
            })
    }

    @Implement(identityInternalContract.setLocalePreference)
    setLocalePreference() {
        return procedure(identityInternalContract.setLocalePreference)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* LocalePreferenceRepository
                const record = yield* repository.upsert(
                    input.userId,
                    input.locale
                )
                return { locale: record.locale, updatedAt: record.updatedAt }
            })
    }
}
