import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AccessAuditService } from '../services/access-audit/access-audit.service'
import { AccessCredentialsService } from '../services/access-credentials/access-credentials.service'
import { AccessDirectoryService } from '../services/access-directory.service'
import { AccessRolesService } from '../services/access-roles/access-roles.service'

const access = bffContract.access

const DELEGATED =
    'the identity service decides what this caller may read or change; the BFF forwards the credentials'

const INVITATION_PUBLIC =
    'the person opening an invitation link has no account yet: the single-use, expiring token is the credential'

/**
 * The Access section's surface.
 *
 * Every procedure is delegated: identity enforces the capability (`user:list`, `role:write`,
 * `audit:read`…), the rank rules and the step-up requirement on the leg it receives, and the BFF
 * only composes and reshapes. The caller's id and role are read from the session, never from the
 * request, so "who is looking" cannot be spoofed by an input.
 */
@Controller()
export class AccessController {
    // ── Overview ─────────────────────────────────────────────────────────────

    @Implement(access.overview)
    overview() {
        return procedure(access.overview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const directory = yield* AccessDirectoryService
                const { user } = context.auth.requireAuth()
                return yield* directory.overview(user.id, user.role ?? null)
            })
    }

    // ── People ───────────────────────────────────────────────────────────────

    @Implement(access.users.list)
    listUsers() {
        return procedure(access.users.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.users(
                    context.auth.requireAuth().user.id,
                    input.query
                )
            })
    }

    @Implement(access.users.get)
    getUser() {
        return procedure(access.users.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const directory = yield* AccessDirectoryService
                const { user, session } = context.auth.requireAuth()
                return yield* directory.user(
                    user.id,
                    session.id,
                    input.params.id
                )
            })
    }

    @Implement(access.users.setRole)
    setUserRole() {
        return procedure(access.users.setRole)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.setRole(
                    input.params.id,
                    input.body.role
                )
            })
    }

    @Implement(access.users.setSuspension)
    setUserSuspension() {
        return procedure(access.users.setSuspension)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.setSuspension(
                    input.params.id,
                    input.body.suspended
                )
            })
    }

    @Implement(access.users.setPassword)
    setUserPassword() {
        return procedure(access.users.setPassword)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.setPassword(
                    input.params.id,
                    input.body.password
                )
            })
    }

    @Implement(access.users.revokeSession)
    revokeUserSession() {
        return procedure(access.users.revokeSession)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.revokeSession(
                    input.params.id,
                    input.params.sessionId
                )
            })
    }

    @Implement(access.users.revokeAllSessions)
    revokeAllUserSessions() {
        return procedure(access.users.revokeAllSessions)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.revokeAllSessions(input.params.id)
            })
    }

    @Implement(access.users.delete)
    deleteUser() {
        return procedure(access.users.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const directory = yield* AccessDirectoryService
                return yield* directory.remove(input.params.id)
            })
    }

    // ── Roles ────────────────────────────────────────────────────────────────

    @Implement(access.roles.list)
    listRoles() {
        return procedure(access.roles.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const roles = yield* AccessRolesService
                const { user } = context.auth.requireAuth()
                return yield* roles.list(user.id, user.role ?? null)
            })
    }

    @Implement(access.roles.create)
    createRole() {
        return procedure(access.roles.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                // `input.template` is provenance: identity stores it on create, but still
                // derives every grant from `permissions` alone.
                return yield* roles.create({
                    name: input.name,
                    label: input.label,
                    rank: input.rank,
                    description: input.description,
                    scope: input.scope,
                    resourceId: input.resourceId,
                    permissions: input.permissions,
                    template: input.template ?? null,
                })
            })
    }

    @Implement(access.roles.update)
    updateRole() {
        return procedure(access.roles.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(access.roles.delete)
    deleteRole() {
        return procedure(access.roles.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.remove(input.params.id)
            })
    }

    @Implement(access.roles.assignments)
    listRoleAssignments() {
        return procedure(access.roles.assignments)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.assignments(input.query ?? {})
            })
    }

    @Implement(access.roles.assign)
    assignRole() {
        return procedure(access.roles.assign)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.assign(input)
            })
    }

    @Implement(access.roles.unassign)
    unassignRole() {
        return procedure(access.roles.unassign)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.unassign(input.params.id)
            })
    }

    @Implement(access.roles.effective)
    roleEffective() {
        return procedure(access.roles.effective)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.effective(input.query)
            })
    }

    @Implement(access.roles.scopeOptions)
    roleScopeOptions() {
        return procedure(access.roles.scopeOptions)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const roles = yield* AccessRolesService
                return yield* roles.scopeOptions()
            })
    }

    @Implement(access.roles.templates)
    roleTemplates() {
        return procedure(access.roles.templates)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.templates(input.query?.scope)
            })
    }

    @Implement(access.roles.templateDiff)
    roleTemplateDiff() {
        return procedure(access.roles.templateDiff)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.templateDiff(
                    input.params.slug,
                    input.query?.roleId
                )
            })
    }

    // ── Effective access, simulation and decisions ───────────────────────────

    @Implement(access.effective)
    effectiveAccess() {
        return procedure(access.effective)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.effectiveExplain(input.query)
            })
    }

    @Implement(access.simulate)
    simulateAccess() {
        return procedure(access.simulate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.simulate(input)
            })
    }

    @Implement(access.decisionLog)
    decisionLog() {
        return procedure(access.decisionLog)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const roles = yield* AccessRolesService
                return yield* roles.decisions(input.query.limit)
            })
    }

    // ── Invitations ──────────────────────────────────────────────────────────

    @Implement(access.invitations.list)
    listInvitations() {
        return procedure(access.invitations.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const credentials = yield* AccessCredentialsService
                const { user } = context.auth.requireAuth()
                return yield* credentials.invitations(
                    user.id,
                    user.role ?? null
                )
            })
    }

    @Implement(access.invitations.create)
    createInvitation() {
        return procedure(access.invitations.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.invite(input.email, input.role)
            })
    }

    @Implement(access.invitations.revoke)
    revokeInvitation() {
        return procedure(access.invitations.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.revokeInvitation(input.params.id)
            })
    }

    @Implement(access.invitations.resend)
    resendInvitation() {
        return procedure(access.invitations.resend)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.resendInvitation(input.params.id)
            })
    }

    /**
     * PUBLIC: the recipient has no account yet. The single-use, expiring token in the link is the
     * credential, and identity decides what it still allows.
     */
    @Implement(access.invitations.preview)
    previewInvitation() {
        return procedure(access.invitations.preview)
            .use(publicAccess())
            .use(accessPublic(INVITATION_PUBLIC))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.previewInvitation(input.params.token)
            })
    }

    @Implement(access.invitations.accept)
    acceptInvitation() {
        return procedure(access.invitations.accept)
            .use(publicAccess())
            .use(accessPublic(INVITATION_PUBLIC))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.acceptInvitation(
                    input.token,
                    input.name,
                    input.password
                )
            })
    }

    // ── API keys ─────────────────────────────────────────────────────────────

    @Implement(access.keys.list)
    listKeys() {
        return procedure(access.keys.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const credentials = yield* AccessCredentialsService
                const { user } = context.auth.requireAuth()
                return yield* credentials.keys(user.id, user.role ?? null)
            })
    }

    @Implement(access.keys.create)
    createKey() {
        return procedure(access.keys.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.mintKey(
                    input.name,
                    input.role,
                    input.expiresInDays,
                    input.scope,
                    input.ipAllowlist
                )
            })
    }

    @Implement(access.keys.rename)
    renameKey() {
        return procedure(access.keys.rename)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.renameKey(
                    input.params.id,
                    input.body.name
                )
            })
    }

    @Implement(access.keys.rotate)
    rotateKey() {
        return procedure(access.keys.rotate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.rotateKey(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(access.keys.revoke)
    revokeKey() {
        return procedure(access.keys.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* AccessCredentialsService
                return yield* credentials.revokeKey(input.params.id)
            })
    }

    // ── Audit log ────────────────────────────────────────────────────────────

    @Implement(access.audit.list)
    listAudit() {
        return procedure(access.audit.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const audit = yield* AccessAuditService
                return yield* audit.list(input.query)
            })
    }

    @Implement(access.audit.export)
    exportAudit() {
        return procedure(access.audit.export)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const audit = yield* AccessAuditService
                return yield* audit.export(input.query ?? {})
            })
    }
}
