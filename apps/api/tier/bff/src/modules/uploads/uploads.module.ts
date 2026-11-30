import { createModuleContext } from '@deployer/nest-effect'

import { UploadsController } from './controllers/uploads.controller'
import { ArchiveStoreService } from './services/archive-store.service'

/**
 * Uploaded archives.
 *
 * OWNS its store outright: there is no service behind an archive until the
 * project/service records can name one. This is therefore one of the few BFF
 * modules with no `ServiceClientRegistry` dependency — see `uploads.controller`
 * for why that is honest rather than a shortcut.
 */
export class UploadsModule extends createModuleContext({
    controllers: [UploadsController],
    providers: [
        { provide: ArchiveStoreService, useClass: ArchiveStoreService.live },
    ],
}) {}
