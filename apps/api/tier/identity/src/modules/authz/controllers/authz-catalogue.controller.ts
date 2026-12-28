import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { authzCatalogueSnapshotContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { PermissionStoreService } from '@deployer/shared/core/authz/permission-store.service'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

/**
 * Serves the role catalogue to the other services (database-per-service).
 *
 * Identity is the single writer of the authz tables, so every peer asks it instead of reading them. The caller is a SYSTEM
 * actor (`requireSystemActor('identity')`): a peer service signs a short-lived claim addressed to identity with the platform
 * secret, so a process that merely reaches this port is refused.
 *
 * The answer is the snapshot identity itself decides from (`PermissionStoreService`'s Effect-native `snapshot`), so a
 * peer can never hold a different policy than the one identity enforces. A failed read fails the procedure, which the
 * caller treats as "keep the previous snapshot" rather than as "no permissions".
 */
@Controller()
export class AuthzCatalogueController {
    @Implement(authzCatalogueSnapshotContract)
    snapshot() {
        return procedure(authzCatalogueSnapshotContract)
            .use(requireSystemActor('identity'))
            .use(
                accessDelegated(
                    'a peer service authenticated with the platform secret and signs a claim addressed to identity; the catalogue is the same policy identity enforces, read-only'
                )
            )
            .effect(function* () {
                const store = yield* PermissionStoreService
                const snapshot = store.snapshot
                if (snapshot === undefined) {
                    return yield* Effect.fail(
                        new Error('the PermissionStore has no snapshot source')
                    )
                }
                const bindedSnapshot = snapshot.bind(store) as typeof snapshot
                const catalogue = yield* Effect.suspend(() =>
                    bindedSnapshot()
                )
                return {
                    epoch: catalogue.epoch,
                    roles: catalogue.roles.map((role) => ({
                        name: role.name,
                        permissions: [...role.permissions],
                        ...(role.scope === undefined
                            ? {}
                            : { scope: role.scope }),
                        resourceId: role.resourceId ?? null,
                    })),
                    assignments: [...(catalogue.assignments ?? [])],
                    modes: catalogue.modes,
                    killSwitch: catalogue.killSwitch,
                    mfaPolicy:
                        catalogue.mfaPolicy === undefined ||
                        catalogue.mfaPolicy === null
                            ? null
                            : {
                                  ...catalogue.mfaPolicy,
                                  roles: [...catalogue.mfaPolicy.roles],
                                  projects: [...catalogue.mfaPolicy.projects],
                              },
                }
            })
    }
}
