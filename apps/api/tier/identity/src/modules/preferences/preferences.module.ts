import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { LocalePreferenceInternalController } from './controllers/locale-preference-internal.controller'
import { LocalePreferenceRepository } from './repositories/locale-preference.repository'

/** Identity owns the per-user locale preference row; the BFF reads/writes it through the peer contract. */
export class PreferencesDomainModule extends createModuleContext(
    {
        controllers: [LocalePreferenceInternalController],
        providers: [
            {
                provide: LocalePreferenceRepository,
                useClass: LocalePreferenceRepository.live,
            },
        ],
    },
    DatabasePort
) {}
