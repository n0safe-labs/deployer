import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import type { Condition } from '@deployer/auth/authz'
import {
    authzCatalogueSnapshotContract,
    type AuthzCatalogueSnapshot,
} from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { PermissionStoreService } from '@deployer/shared/core/authz/permission-store.service'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

type WireAssignment = NonNullable<AuthzCatalogueSnapshot['assignments']>[number]

/** The shared condition type carries readonly arrays; the wire schema carries mutable ones. */
function wireCondition(condition: Condition): WireAssignment['condition'] {
    if ('ownerOnly' in condition) return { ownerOnly: true }
    if ('kind' in condition) {
        return { kind: condition.kind, params: { ...condition.params } }
    }
    const notEnvironment = condition.notEnvironment
    return notEnvironment === undefined
        ? {}
        : { notEnvironment: [...notEnvironment] }
}

/**
 * Serves the role catalogue to the other services (database-per-service).
 *
 * Identity is the single writer of the authz tables, so every peer asks it instead of reading them. The caller is a SYSTEM
 * actor (`requireSystemActor('identity')`): a peer service signs a short-lived claim addressed to identity with the platform
 * secret, so a process that merely reaches this port is refused.
 *
 * The answer is the snapshot identity itself decides from (`PermissionStoreService.snapshot`), so a peer can never hold a
 * different policy than the one identity enforces. A failed read rejects, which the caller treats as "keep the previous
 * snapshot" rather than as "no permissions".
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
                const catalogue = yield* Effect.promise(() =>
                    store.snapshot === undefined
                        ? Promise.reject(
                              new Error(
                                  'the PermissionStore has no snapshot source'
                              )
                          )
                        : store.snapshot()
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
                    assignments: (catalogue.assignments ?? []).map(
                        (assignment) => {
                            const { condition, scopeSelector, ...rest } =
                                assignment
                            return {
                                ...rest,
                                scope: { ...assignment.scope },
                                ...(condition === undefined
                                    ? {}
                                    : { condition: wireCondition(condition) }),
                                ...(scopeSelector === undefined
                                    ? {}
                                    : {
                                          scopeSelector: { ...scopeSelector },
                                      }),
                            }
                        }
                    ),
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
                    ...(catalogue.mfaOrganizationPolicies === undefined
                        ? {}
                        : {
                              mfaOrganizationPolicies: Object.fromEntries(
                                  Object.entries(
                                      catalogue.mfaOrganizationPolicies
                                  ).map(([organizationId, policy]) => [
                                      organizationId,
                                      {
                                          ...policy,
                                          roles: [...policy.roles],
                                          projects: [...policy.projects],
                                      },
                                  ])
                              ),
                          }),
                    ...(catalogue.violations === undefined ||
                    catalogue.violations.length === 0
                        ? {}
                        : {
                              violations: catalogue.violations.map(
                                  (violation) => ({ ...violation })
                              ),
                          }),
                }
            })
    }
}
