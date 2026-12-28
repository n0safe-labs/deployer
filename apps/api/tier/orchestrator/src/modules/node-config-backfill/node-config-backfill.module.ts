import { createModuleContext } from '@deployer/nest-effect'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { NodeConfigBackfillBootstrap } from './node-config-backfill.bootstrap'
import { NodeConfigBackfillService } from './node-config-backfill.service'

/**
 * The projection backfill seam: one Effect service, exported for setup-triggered writes, plus the
 * boot provider that runs it once before the app listens.
 */
export class NodeConfigBackfillModule extends createModuleContext({
    providers: [
        {
            provide: NodeConfigBackfillService,
            useFactory: (nodeConfig: LocalNodeConfig['Service']) =>
                new NodeConfigBackfillService.live(nodeConfig),
            inject: [LocalNodeConfig],
        },
        {
            provide: NodeConfigBackfillBootstrap,
            useFactory: (backfill: NodeConfigBackfillService['Service']) =>
                new NodeConfigBackfillBootstrap(backfill),
            inject: [NodeConfigBackfillService],
        },
    ],
    exports: [NodeConfigBackfillService],
}) {}
