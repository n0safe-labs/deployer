import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { NodeTelemetryController } from './node-telemetry.controller'
import { NodeTelemetryIngestForwarderImpl } from './node-telemetry.ingest-forwarder'
import {
    NodeTelemetryClientsPort,
    NodeTelemetryIngestForwarder,
} from './node-telemetry.port'
import { NodeTelemetryService } from './node-telemetry.service'

/**
 * Node hardware/telemetry screen surface (H09 F2).
 *
 * Reads forward to fleet through `ServiceClientRegistry.effectFor` with the
 * caller's credentials. Ingest re-signs the verified system actor for fleet
 * using the injected platform secret. Register once in `BffModule` (snippet in
 * the H09 integration report); no existing BFF module is edited.
 */
export class NodeTelemetryModule extends createModuleContext(
    {
        controllers: [NodeTelemetryController],
        providers: [
            {
                provide: NodeTelemetryClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: NodeTelemetryIngestForwarder,
                inject: [PlatformSecret],
                useFactory: (secrets: PlatformSecretShape) =>
                    new NodeTelemetryIngestForwarderImpl(
                        new ServiceClient.live(),
                        secrets
                    ),
            },
            {
                provide: NodeTelemetryService,
                useClass: NodeTelemetryService.live,
            },
        ],
        exports: [NodeTelemetryService],
    },
    NodeTelemetryClientsPort,
    NodeTelemetryIngestForwarder,
    PlatformSecret
) {}
