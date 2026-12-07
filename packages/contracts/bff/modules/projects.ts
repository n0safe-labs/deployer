import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { projectResourceConfigSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    projectAckSchema,
    projectCreateInputSchema,
    projectCreatedSchema,
    projectDetailViewSchema,
    projectDomainAddInputSchema,
    projectDomainAddedSchema,
    projectDomainVerifiedSchema,
    projectListQuerySchema,
    projectListViewSchema,
} from './service-schemas'

/**
 * Projects: the one thing the dashboard needs before it can create a real service.
 *
 * The tree group that carries a `projectId` is a real project. Without this route the
 * add-service form can only create browser drafts. The owning project service still
 * decides who may create one; the BFF forwards the caller's credentials.
 */
const projectOps = standard.zod(projectCreatedSchema, 'project')

export const bffProjectCreateContract = projectOps
    .create()
    .path('/projects')
    .input((b) => b.body(projectCreateInputSchema))
    .output(projectCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const projectListOps = standard.zod(projectListViewSchema, 'projectList')
const projectDetailOps = standard.zod(projectDetailViewSchema, 'projectDetail')

/**
 * Projects, paginated — the list the CLI's `projects list` and the dashboard's
 * Projects section read.
 *
 * The project service already owns the filter language and the caller's access
 * scope (`memberId` is intersected with the caller's membership, never widened),
 * so this procedure forwards the translated query and reshapes nothing but the
 * page envelope.
 */
export const bffProjectListContract = projectListOps
    .list()
    .path('/projects')
    .input((b) => b.query(projectListQuerySchema))
    .output(projectListViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One project with its services, environments, domains and the sections that could not be read. */
export const projectGetContract = projectDetailOps
    .read({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) => b.params((p) => p`/projects/${p('projectId', z.string())}`))
    .output(projectDetailViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const domainAddedOps = standard.zod(
    projectDomainAddedSchema,
    'projectDomainAdded'
)
const domainVerifiedOps = standard.zod(
    projectDomainVerifiedSchema,
    'projectDomainVerified'
)
const ackOps = standard.zod(projectAckSchema, 'projectAck')

export const projectAddDomainContract = domainAddedOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.string())}/domains`)
            .body(projectDomainAddInputSchema)
    )
    .output(projectDomainAddedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectVerifyDomainContract = domainVerifiedOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.string())}/domains/${p('domainId', z.string())}/verify`
            )
            .body(z.object({}))
    )
    .output(projectDomainVerifiedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectRemoveDomainContract = ackOps
    .delete({ idFieldName: 'domainId', idSchema: z.string() })
    .input((b) =>
        b.params(
            (p) =>
                p`/projects/${p('projectId', z.string())}/domains/${p('domainId', z.string())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const resourceConfigOps = standard.zod(
    projectResourceConfigSchema,
    'projectResourceConfig'
)

export const projectResourceConfigUpdateInputSchema = z
    .object(projectResourceConfigSchema.shape)
    .partial()

/**
 * The per-project service quota and the resource defaults a new service starts with.
 *
 * The project service owns the values and the rule; the BFF exposes them on the project
 * screen and forwards the caller's credentials. Saving `maxServicesPerProject` here is
 * what lifts a project out of "20 of 20" without a deploy.
 */
export const projectResourceConfigReadContract = resourceConfigOps
    .read({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) =>
        b.params(
            (p) => p`/projects/${p('projectId', z.string())}/config/resource`
        )
    )
    .output(projectResourceConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectResourceConfigUpdateContract = resourceConfigOps
    .patch({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.string())}/config/resource`
            )
            .body(projectResourceConfigUpdateInputSchema)
    )
    .output(projectResourceConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const resourceConfigContract = oc.router({
    read: projectResourceConfigReadContract,
    update: projectResourceConfigUpdateContract,
})

export const projectsContract = oc.router({
    list: bffProjectListContract,
    get: projectGetContract,
    create: bffProjectCreateContract,
    addDomain: projectAddDomainContract,
    verifyDomain: projectVerifyDomainContract,
    removeDomain: projectRemoveDomainContract,
    resourceConfig: resourceConfigContract,
})

export type ProjectsContract = typeof projectsContract
