import { Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    permissionsInRoles,
    type CapabilitySet,
    type Permission,
} from '@deployer/auth/authz'

import { StorageFailure } from '../../modules/database/storage-failure'
import {
    PeerReads,
    projectInternalReadsContract,
} from '../../modules/peer-reads/peer-reads'

import type {
    EffectScopeCapabilitySource,
    ScopeCapabilityQuery,
} from '../scope-capability-source'

const NONE: CapabilitySet = { permissions: [], sources: [] }

/**
 * Project-scope capabilities answered by the project service through its signed internal-reads
 * contract (`SEC-059`).
 *
 * The edge owns no project tables: ownership and collaborator membership come from
 * `projectInternalReadsContract.projectAccess`, and environment ownership from
 * `environmentProjectId`. Both map through the SAME role declaration the platform store
 * reads — `SYSTEM_ROLES_TABLE` + `permissionsInRoles` — so no second role table exists here.
 */
export class RemoteProjectScopeCapabilitySource {
    static readonly live = class RemoteProjectScopeCapabilitySourceImpl implements EffectScopeCapabilitySource {
        constructor(private readonly peer: PeerReads) {}

        /**
         * Effect-native capability answer, consumed by the `access-policy` union adapter.
         */
        capabilities({
            actorId,
            scope,
        }: ScopeCapabilityQuery): Effect.Effect<
            CapabilitySet | null,
            StorageFailure
        > {
            // Only this tier's own scope kind; anything else keeps the platform fallback.
            if (scope.kind !== 'project' || scope.id === undefined)
                return Effect.succeed(null)
            return this.projectCapabilitiesEffect(actorId, scope.id)
        }

        /**
         * The project membership answer for one actor and project.
         *
         * Exposed beside `capabilities` because the identity role writer (`FEAT-112`) must ask the
         * SAME authority whether a caller manages a project before it grants a project-scoped role.
         */
        projectCapabilitiesEffect(
            actorId: string,
            projectId: string
        ): Effect.Effect<CapabilitySet | null, StorageFailure> {
            const peer = this.peer
            return Effect.gen(function* () {
                const { access } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.projectAccess({ projectId, actorId })
                )

                // An id nobody owns is not a member: an explicit empty answer, never a fallback that could widen.
                if (access === null) return NONE
                const role =
                    access.ownerId === actorId
                        ? 'owner'
                        : access.collaboratorRole
                if (role === null) return NONE

                return {
                    permissions: permissionsInRoles(
                        SYSTEM_ROLES_TABLE,
                        role,
                        'project'
                    ) as readonly Permission[],
                    sources: [`project ${role}`],
                }
            })
        }

        /** The project an environment belongs to, or null when the environment does not exist. */
        environmentProjectIdEffect(
            environmentId: string
        ): Effect.Effect<string | null, StorageFailure> {
            const peer = this.peer
            return Effect.gen(function* () {
                const { projectId } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.environmentProjectId({ environmentId })
                )
                return projectId ?? null
            })
        }
    }
}
