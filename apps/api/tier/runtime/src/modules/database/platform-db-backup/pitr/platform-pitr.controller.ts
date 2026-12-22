import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { platformPitrContract } from '@deployer/runtime-contracts/modules/platform-db-pitr'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PLATFORM_DB_BACKUP_ROLES } from '../../services/platform-db-backup/platform-db-backup.service'
import { toPlatformPitrOrpcError } from './platform-pitr.errors'
import { PlatformPitrService } from './platform-pitr.service'

const PLATFORM_PITR_SCOPE_REASON =
    'platform database PITR planning, scratch verification and cutover are platform-administrator operations; cutover additionally requires confirm: true'

type AuthContext = {
    readonly auth?: {
        readonly user?: { readonly id?: unknown } | null
    }
}

function actorOf(context: unknown): string | null {
    const auth = (context as AuthContext | null)?.auth
    const id = auth?.user?.id
    return typeof id === 'string' && id.length > 0 ? id : null
}

function mapRefusals<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.catch((error) => Effect.fail(toPlatformPitrOrpcError(error)))
    )
}

/**
 * Platform/global Postgres PITR (`/platform-db/pitr`).
 *
 * Every procedure is a platform-operator action gated by `requireAuth`,
 * `requirePlatformRole` and exactly one `accessDeferred`. The service owns the
 * real rules: dry-run planning, scratch verification, confirmed cutover,
 * persisted ledger and typed dependency refusals.
 */
@Controller()
export class PlatformPitrController {
    @Implement(platformPitrContract.status)
    status() {
        return procedure(platformPitrContract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* () {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(pitr.status())
            })
    }

    @Implement(platformPitrContract.configure)
    configure() {
        return procedure(platformPitrContract.configure)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.configure({
                        actor: actorOf(context),
                        ...input.body,
                    })
                )
            })
    }

    @Implement(platformPitrContract.baseBackups)
    baseBackups() {
        return procedure(platformPitrContract.baseBackups)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* () {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(pitr.listBaseBackups())
            })
    }

    @Implement(platformPitrContract.wal)
    wal() {
        return procedure(platformPitrContract.wal)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* () {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(pitr.listWal())
            })
    }

    @Implement(platformPitrContract.retentionPlan)
    retentionPlan() {
        return procedure(platformPitrContract.retentionPlan)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ context }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.retentionPlan({ actor: actorOf(context) })
                )
            })
    }

    @Implement(platformPitrContract.restorePlan)
    restorePlan() {
        return procedure(platformPitrContract.restorePlan)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.planRestore({
                        actor: actorOf(context),
                        targetTime: input.body.targetTime,
                    })
                )
            })
    }

    @Implement(platformPitrContract.verifyRestore)
    verifyRestore() {
        return procedure(platformPitrContract.verifyRestore)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.verifyRestore({
                        actor: actorOf(context),
                        restorePointId: input.params.restorePointId,
                    })
                )
            })
    }

    @Implement(platformPitrContract.cutover)
    cutover() {
        return procedure(platformPitrContract.cutover)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.cutover({
                        actor: actorOf(context),
                        restorePointId: input.params.restorePointId,
                        confirm: input.body.confirm,
                    })
                )
            })
    }

    @Implement(platformPitrContract.history)
    history() {
        return procedure(platformPitrContract.history)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.history({ limit: input.query.limit })
                )
            })
    }

    @Implement(platformPitrContract.events)
    events() {
        return procedure(platformPitrContract.events)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDeferred(PLATFORM_PITR_SCOPE_REASON))
            .effect(function* ({ input }) {
                const pitr = yield* PlatformPitrService
                return yield* mapRefusals(
                    pitr.events({ limit: input.query.limit })
                )
            })
    }
}
