import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'

import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectsReadService } from '../services/projects-read.service'
import { ProjectsWriteService } from '../services/projects-write.service'

const DELEGATED =
    'the project service decides who may create a project; the BFF forwards the credentials'

const LIFECYCLE_DELEGATED =
    'the project service decides who may manage members, invitations, ownership transfers, archive and restore for this project; the BFF forwards the caller credentials'

const INVITATION_PREVIEW_PUBLIC =
    'token is the credential; response exposes only project name, role, expiry'

/**
 * Projects: the minimal create route the add-service form needs to exist for real.
 *
 * Every rule lives in the project service. The BFF only forwards the caller and
 * reshapes the created row to the id and name the tree needs.
 */
@Controller()
export class ProjectsController {
    @Implement(bffContract.projects.list)
    list() {
        return procedure(bffContract.projects.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsReadService
                return yield* projects.list(input.query)
            })
    }

    @Implement(bffContract.projects.get)
    get() {
        return procedure(bffContract.projects.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const projects = yield* ProjectsReadService
                return yield* projects.detail(
                    input.params.projectId,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.projects.create)
    create() {
        return procedure(bffContract.projects.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.createProject(input)
            })
    }

    @Implement(bffContract.projects.addDomain)
    addDomain() {
        return procedure(bffContract.projects.addDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.addDomain(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffContract.projects.verifyDomain)
    verifyDomain() {
        return procedure(bffContract.projects.verifyDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.verifyDomain(
                    input.params.projectId,
                    input.params.domainId
                )
            })
    }

    @Implement(bffContract.projects.removeDomain)
    removeDomain() {
        return procedure(bffContract.projects.removeDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.removeDomain(
                    input.params.projectId,
                    input.params.domainId
                )
            })
    }

    @Implement(bffContract.projects.resourceConfig.read)
    readResourceConfig() {
        return procedure(bffContract.projects.resourceConfig.read)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsReadService
                return yield* projects.resourceConfig(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.resourceConfig.update)
    updateResourceConfig() {
        return procedure(bffContract.projects.resourceConfig.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.updateResourceConfig(
                    input.params.projectId,
                    input.body ?? {}
                )
            })
    }

    // ── E02 lifecycle ────────────────────────────────────────────────────────

    @Implement(bffContract.projects.members.list)
    listMembers() {
        return procedure(bffContract.projects.members.list)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsReadService
                return yield* projects.listMembers(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.invitations.create)
    createInvitation() {
        return procedure(bffContract.projects.invitations.create)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.createInvitation(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffContract.projects.invitations.list)
    listInvitations() {
        return procedure(bffContract.projects.invitations.list)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.listInvitations(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.invitations.revoke)
    revokeInvitation() {
        return procedure(bffContract.projects.invitations.revoke)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.revokeInvitation(
                    input.params.projectId,
                    input.params.invitationId
                )
            })
    }

    /**
     * PUBLIC: the recipient may have no session yet. The token in the link is
     * the credential, and the project service answers only the preview fields.
     */
    @Implement(bffContract.projects.invitations.preview)
    previewInvitation() {
        return procedure(bffContract.projects.invitations.preview)
            .use(publicAccess())
            .use(accessPublic(INVITATION_PREVIEW_PUBLIC))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.previewInvitation(input.params.token)
            })
    }

    @Implement(bffContract.projects.invitations.accept)
    acceptInvitation() {
        return procedure(bffContract.projects.invitations.accept)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.acceptInvitation(input.params.token)
            })
    }

    @Implement(bffContract.projects.ownership.preview)
    previewOwnership() {
        return procedure(bffContract.projects.ownership.preview)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.previewTransfer(
                    input.params.projectId,
                    input.query.userId
                )
            })
    }

    @Implement(bffContract.projects.ownership.offer)
    offerOwnership() {
        return procedure(bffContract.projects.ownership.offer)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.createTransferOffer(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffContract.projects.ownership.get)
    getOwnership() {
        return procedure(bffContract.projects.ownership.get)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.getTransferOffer(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.ownership.accept)
    acceptOwnership() {
        return procedure(bffContract.projects.ownership.accept)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.acceptTransfer(input.params.transferId)
            })
    }

    @Implement(bffContract.projects.ownership.decline)
    declineOwnership() {
        return procedure(bffContract.projects.ownership.decline)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.declineTransfer(input.params.transferId)
            })
    }

    @Implement(bffContract.projects.ownership.cancel)
    cancelOwnership() {
        return procedure(bffContract.projects.ownership.cancel)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.cancelTransfer(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.archive)
    archiveProject() {
        return procedure(bffContract.projects.archive)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.archiveProject(input.params.projectId)
            })
    }

    @Implement(bffContract.projects.restore)
    restoreProject() {
        return procedure(bffContract.projects.restore)
            .use(requireAuth())
            .use(accessDelegated(LIFECYCLE_DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectsWriteService
                return yield* projects.restoreProject(input.params.projectId)
            })
    }
}
