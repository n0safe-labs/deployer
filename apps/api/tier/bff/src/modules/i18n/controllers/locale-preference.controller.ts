import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { i18nContract } from '@deployer/bff-contracts/modules/i18n'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { LocalePreferenceService } from '../services/locale-preference.service'

const DELEGATED =
    'the caller may only read and write their own locale preference'

/**
 * The caller's own language preference.
 *
 * ── WHY THE ID IS READ HERE ─────────────────────────────────────────────────
 * This is the only layer that holds the session. The id is taken from the narrowed
 * `context.auth.user` and passed to the service; it is never read from a body or a
 * query, so there is no way to spell "someone else's preference".
 *
 * The write is delegated rather than access-checked: the rule is the session's own
 * row, and the service is the one that enforces the supported-locale list.
 */
@Controller()
export class LocalePreferenceController {
    @Implement(i18nContract.getPreference)
    getPreference() {
        return procedure(i18nContract.getPreference)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const preferences = yield* LocalePreferenceService
                return yield* preferences.read(context.auth.user.id)
            })
    }

    @Implement(i18nContract.setPreference)
    setPreference() {
        return procedure(i18nContract.setPreference)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const preferences = yield* LocalePreferenceService
                return yield* preferences.write(
                    context.auth.user.id,
                    input.locale
                )
            })
    }
}
