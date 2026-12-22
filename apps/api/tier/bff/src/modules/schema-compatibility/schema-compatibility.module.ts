import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { SchemaCompatibilityController } from './controllers/schema-compatibility.controller'
import { SchemaCompatibilityClientsPort } from './schema-compatibility.clients.port'
import { SchemaCompatibilityService } from './schema-compatibility.service'

/**
 * I06 F3 — schema compatibility consensus, matrix and migration gate screen
 * module. Forwards every procedure to the fleet service via the shared typed
 * registry; the fleet service owns rows, consensus, refusals and audit.
 */
export class SchemaCompatibilityModule extends createModuleContext(
    {
        controllers: [SchemaCompatibilityController],
        providers: [
            {
                provide: SchemaCompatibilityClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: SchemaCompatibilityService,
                useClass: SchemaCompatibilityService.live,
            },
        ],
    },
    SchemaCompatibilityClientsPort,
    SchemaCompatibilityService
) {}
