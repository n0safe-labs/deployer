import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import { BackupEncryption } from './backup-encryption/backup-encryption.service'

/**
 * AES-256-GCM for both backup families.
 *
 * The key comes from `BACKUP_ENCRYPTION_KEY` (or the HKDF-derived
 * `BACKUP_ENCRYPTION_KDF_SECRET`); the module holds no key state and both
 * domain modules import this one tag.
 */
export class BackupEncryptionModule extends createModuleContext({
    imports: [EnvModule],
    providers: [
        {
            provide: BackupEncryption,
            useFactory: (env: EnvService) => new BackupEncryption.live(env),
            inject: [EnvService],
        },
    ],
    exports: [BackupEncryption],
}) {}
