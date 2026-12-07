import { createGlobalModule } from '@deployer/nest-effect'

import { RelayConfig } from './relay-config'

/** Process-wide relay configuration. Global because every domain module reads it. */
export class RelayConfigModule extends createGlobalModule({
    providers: [{ provide: RelayConfig, useClass: RelayConfig.live }],
    exports: [RelayConfig],
}) {}
