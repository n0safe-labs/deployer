import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import { BackupDestination } from './backup-destination/backup-destination.service'

/**
 * The env-first S3-compatible destination, shared by the platform database
 * backup and the service-volume backup.
 *
 * It has no lifecycle and no database row: the configuration is the
 * `BACKUP_S3_*` environment block, resolved on use. Both domain modules import
 * this module and yield the same tag.
 */
export class BackupDestinationModule extends createModuleContext({
    imports: [EnvModule],
    providers: [
        {
            provide: BackupDestination,
            useFactory: (env: EnvService) => new BackupDestination.live(env),
            inject: [EnvService],
        },
    ],
    exports: [BackupDestination],
}) {}
