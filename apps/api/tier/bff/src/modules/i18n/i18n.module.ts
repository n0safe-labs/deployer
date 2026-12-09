import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { LocalePreferenceController } from './controllers/locale-preference.controller'
import { LocalePreferenceRepository } from './repositories/locale-preference.repository'
import { LocalePreferenceService } from './services/locale-preference.service'

/**
 * Language preference — the caller's own locale.
 *
 * The row is in the platform database (`user_locale_preferences`), so the context
 * names `DatabasePort`. There is no service client: the preference is a BFF-owned
 * screen fact, not a rule another service enforces.
 *
 * `i18nContract` is imported by subpath so this module compiles before the BFF
 * contract barrel composes the namespace; the registration snippet is in
 * `docs/feature-wave/B10-i18n-integration.md`.
 */
export class I18nModule extends createModuleContext(
    {
        controllers: [LocalePreferenceController],
        providers: [
            {
                provide: LocalePreferenceRepository,
                useClass: LocalePreferenceRepository.live,
            },
            {
                provide: LocalePreferenceService,
                useClass: LocalePreferenceService.live,
            },
        ],
        exports: [LocalePreferenceRepository, LocalePreferenceService],
    },
    DatabasePort
) {}
