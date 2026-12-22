import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { SchemaCompatibilityController } from './controllers/schema-compatibility.controller'
import { SchemaCompatibilityRepository } from './schema-compatibility.repository'
import { SchemaCompatibilityService } from './schema-compatibility.service'

/**
 * I06 Feature 3 — migration compatibility / N-1 version-skew + schema-version
 * writers/consensus + join/readiness/upgrade refusals.
 *
 * Reads/writes the existing `schema_version` and `cluster_migration_state`
 * tables. Register this module once from the fleet app module (snippet in
 * docs/feature-wave/I06-integration.md); no shared barrel is edited here.
 */
export class SchemaCompatibilityModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [SchemaCompatibilityController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            {
                provide: SchemaCompatibilityRepository,
                useClass: SchemaCompatibilityRepository.live,
            },
            {
                provide: SchemaCompatibilityService,
                useClass: SchemaCompatibilityService.live,
            },
        ],
        exports: [SchemaCompatibilityService],
    },
    SchemaCompatibilityRepository,
    SchemaCompatibilityService,
    FleetDb,
    DatabasePort
) {}
