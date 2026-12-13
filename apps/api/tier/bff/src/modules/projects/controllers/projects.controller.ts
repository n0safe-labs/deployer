import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectsReadService } from '../services/projects-read.service'
import { ProjectsWriteService } from '../services/projects-write.service'

const DELEGATED =
    'the project service decides who may create a project; the BFF forwards the credentials'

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
}
