import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    uploadArchiveCreateContract,
    uploadArchiveGetContract,
} from '@deployer/bff-contracts/modules/uploads'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ArchiveStoreService } from '../services/archive-store.service'

/**
 * Uploaded archives — the add-service form's `upload` source.
 *
 * ── WHAT IT PROVES ─────────────────────────────────────────────────────────
 * A chosen file is really transferred, checked (extension, MIME, magic bytes,
 * size) and addressable again by the id the form put on the source. The bytes
 * are kept by `ArchiveStoreService`, not by the service record: the project API
 * has no archive field yet, so this route is what makes the path testable today.
 *
 * ── WHY `requireAuth()` IS THE WHOLE GATE ──────────────────────────────────
 * Nothing is stored under a project, so there is no membership to check. Every
 * write is bounded by the store's own size/TTL budget, and reads are keyed by an
 * id only the caller was given.
 */
@Controller()
export class UploadsController {
    @Implement(uploadArchiveCreateContract)
    create() {
        return procedure(uploadArchiveCreateContract)
            .use(requireAuth())
            .use(
                accessPublic(
                    'the archive is keyed by a client-generated id and kept only briefly'
                )
            )
            .effect(function* ({ input }) {
                const store = yield* ArchiveStoreService
                return yield* store.put(input.archiveId, input.file)
            })
    }

    @Implement(uploadArchiveGetContract)
    get() {
        return procedure(uploadArchiveGetContract)
            .use(requireAuth())
            .use(
                accessPublic(
                    'the archive is keyed by a client-generated id and kept only briefly'
                )
            )
            .effect(function* ({ input }) {
                const store = yield* ArchiveStoreService
                return yield* store.get(input.params.archiveId)
            })
    }
}
