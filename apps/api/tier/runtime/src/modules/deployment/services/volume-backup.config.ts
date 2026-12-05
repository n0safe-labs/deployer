import type { EnvService } from '@deployer/shared/config/env/env.module'

import type { VolumeBackupConfigShape } from './volume-backup.ports'

/**
 * The environment reader behind `VolumeBackupConfigPort`.
 *
 * The API's env schema validates `VOLUME_BACKUP_KEEP` (default 7, between 1
 * and 100) at boot, so this reader only forwards the parsed value. It never
 * behaves as a second validation layer.
 */
export class VolumeBackupConfig implements VolumeBackupConfigShape {
    constructor(private readonly env: EnvService) {}

    retentionKeep(): number {
        return this.env.get('VOLUME_BACKUP_KEEP')
    }
}
