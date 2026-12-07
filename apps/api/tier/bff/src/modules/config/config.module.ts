import { createModuleContext } from '@deployer/nest-effect'

import { NetworkModule } from '../network/network.module'
import { SettingsModule } from '../settings/settings.module'

import { ConfigController } from './controllers/config.controller'
import { ConfigService } from './services/config.service'

/**
 * The effective-config facade.
 *
 * It owns no storage and no write of its own: the node/lane/web reads are the
 * exported services the Settings and Network screens already use, and every
 * accepted write goes through the same owner. The imported modules are what make
 * those services reachable from `ConfigService`.
 */
export class ConfigModule extends createModuleContext({
    imports: [SettingsModule, NetworkModule],
    controllers: [ConfigController],
    providers: [{ provide: ConfigService, useClass: ConfigService.live }],
}) {}
