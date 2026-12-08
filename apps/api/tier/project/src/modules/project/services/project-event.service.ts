import { Context } from 'effect'
import * as z from 'zod'

import { projectRoleSchema } from '@deployer/contracts-entities'
import { contractBuilder } from '@deployer/events'
import { BasePooledEventService } from '@deployer/shared/core/modules/events/base/index'
import { type CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

/**
 * One grant write, whatever the action.
 *
 * A removal carries the removed grant's subject and role too: the trail has to say what was taken
 * away, not only that a row disappeared.
 */
const groupGrantEventPayload = z.object({
    groupId: z.string(),
    grantId: z.string(),
    actorId: z.string(),
    subjectType: z.enum(['user', 'role']),
    subjectId: z.string(),
    role: z.enum(['viewer', 'developer', 'maintainer', 'owner']),
    timestamp: z.string(),
})

export const projectEventContracts = {
    projectCreated: contractBuilder()
        .input(z.object({ ownerId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                ownerId: z.string(),
                name: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    projectUpdated: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                ownerId: z.string(),
                changedFields: z.array(z.string()),
                timestamp: z.string(),
            })
        )
        .build(),

    projectDeleted: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                ownerId: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    projectCollaboratorInvited: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                userId: z.string(),
                // The canonical vocabulary from the contract, not a re-typed
                // literal: this enum had listed `admin`/`developer`, which the
                // permission builder does not define, while the stored role is
                // `maintainer`/`deployer` — so the emitted event failed its own
                // schema on every invite.
                role: projectRoleSchema,
                timestamp: z.string(),
            })
        )
        .build(),

    projectCollaboratorRemoved: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                userId: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    projectOwnershipTransferred: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                previousOwnerId: z.string(),
                ownerId: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    projectEnvironmentCreated: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                environmentId: z.string(),
                environmentName: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    projectEnvironmentDeleted: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(
            z.object({
                projectId: z.string(),
                environmentId: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    groupGrantCreated: contractBuilder()
        .input(z.object({ groupId: z.string(), grantId: z.string() }))
        .output(groupGrantEventPayload)
        .build(),

    groupGrantUpdated: contractBuilder()
        .input(z.object({ groupId: z.string(), grantId: z.string() }))
        .output(groupGrantEventPayload)
        .build(),

    groupGrantRemoved: contractBuilder()
        .input(z.object({ groupId: z.string(), grantId: z.string() }))
        .output(groupGrantEventPayload)
        .build(),
} as const

export type ProjectEventContracts = typeof projectEventContracts

export class ProjectEventServiceImpl extends BasePooledEventService<
    ProjectEventContracts,
    'project'
> {
    constructor(streamPool: CoreEventStreamPoolServiceShape) {
        super('project', projectEventContracts, streamPool)
    }
}

/** What consumers may do with the bus: publish and subscribe. */
export type ProjectEventServiceShape = Pick<
    ProjectEventServiceImpl,
    'emitEffect' | 'subscribeEffect'
>

/** Effect key = NestJS token; the module builds the instance over the shared stream pool. */
export class ProjectEventService extends Context.Service<
    ProjectEventService,
    ProjectEventServiceShape
>()('project/ProjectEventService') {}
