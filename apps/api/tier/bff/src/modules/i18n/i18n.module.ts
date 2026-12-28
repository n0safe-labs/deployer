import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { LocalePreferenceController } from './controllers/locale-preference.controller'
import { LocalePreferenceService } from './services/locale-preference.service'

/**
 * Language preference — the caller's own locale.
 *
 * Identity owns `user_locale_preferences`; this module delegates reads and writes
 * through identity's internal contract as `svc-bff`.
 */
export class I18nModule extends createModuleContext(
    {
        controllers: [LocalePreferenceController],
        providers: [
            {
                provide: LocalePreferenceService,
                useClass: LocalePreferenceService.live,
            },
        ],
        exports: [LocalePreferenceService],
    },
    ServiceClients,
    PlatformSecret
) {}
