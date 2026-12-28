import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, type Context } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    storageBucketContract,
    type StorageBucketView,
} from '@deployer/runtime-contracts/modules/storage-buckets'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../../core/runtime.errors'

import { StorageBucketService } from './storage-bucket.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const
const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string; readonly role?: unknown } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new RuntimeForbidden({ reason: 'Authentication required' })
    }
    return context.auth.user.id
}

function isPlatformOperator(context: AuthContext): boolean {
    const role = context.auth.user?.role
    return (
        typeof role === 'string' &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

/**
 * A platform bucket (projectId null) is operator-managed. A project bucket
 * needs the same project role the rest of the project's resources require.
 */
function assertBucketAccess(
    bucket: StorageBucketView,
    context: AuthContext,
    access: Context.Service.Shape<typeof ProjectAccessService>,
    roles: readonly ProjectRole[]
) {
    return Effect.gen(function* () {
        if (bucket.projectId === null) {
            if (!isPlatformOperator(context)) {
                return yield* Effect.fail(
                    new RuntimeForbidden({
                        reason: 'Platform object-storage buckets are managed by platform operators',
                    })
                )
            }
            return
        }
        yield* access.assertProjectAccess(
            bucket.projectId,
            callerId(context),
            roles
        )
    })
}

/**
 * Managed object-storage buckets (B06).
 *
 * The runtime is the executor, not the authorization authority: every procedure
 * re-checks the caller's project role (or operator role for a platform bucket)
 * beside the data. A response never contains the sealed credential.
 */
@Controller()
export class StorageBucketController {
    @Implement(storageBucketContract.list)
    list() {
        return procedure(storageBucketContract.list)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project or platform-operator access before it returns a bucket'
                )
            )
            .effect(function* ({ input, context }) {
                const projectId = input.query.projectId
                if (projectId === undefined) {
                    if (!isPlatformOperator(context)) {
                        return yield* Effect.fail(
                            new RuntimeForbidden({
                                reason: 'Name a project, or ask an operator: this list is not tenant-wide',
                            })
                        )
                    }
                } else {
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        projectId,
                        callerId(context),
                        [...READ_ROLES]
                    )
                }
                const buckets = yield* StorageBucketService
                return yield* buckets.list(input.query)
            })
    }

    @Implement(storageBucketContract.create)
    create() {
        return procedure(storageBucketContract.create)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access or platform-operator access before it provisions anything'
                )
            )
            .effect(function* ({ input, context }) {
                const projectId = input.projectId ?? null
                if (projectId === null) {
                    if (!isPlatformOperator(context)) {
                        return yield* Effect.fail(
                            new RuntimeForbidden({
                                reason: 'Creating a platform bucket requires a platform operator',
                            })
                        )
                    }
                } else {
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        projectId,
                        callerId(context),
                        [...MANAGE_ROLES]
                    )
                }
                const buckets = yield* StorageBucketService
                return yield* buckets.create(input)
            })
    }

    @Implement(storageBucketContract.get)
    get() {
        return procedure(storageBucketContract.get)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it returns a bucket'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return bucket
            })
    }

    @Implement(storageBucketContract.delete)
    delete() {
        return procedure(storageBucketContract.delete)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it deletes a bucket'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.remove(input.params.bucketId, input.body)
            })
    }

    @Implement(storageBucketContract.rotateCredentials)
    rotateCredentials() {
        return procedure(storageBucketContract.rotateCredentials)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it rotates a credential'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.rotateCredentials(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.presignGet)
    presignGet() {
        return procedure(storageBucketContract.presignGet)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it signs a URL'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return yield* buckets.presignGet(
                    input.params.bucketId,
                    input.body
                )
            })
    }

    @Implement(storageBucketContract.presignPut)
    presignPut() {
        return procedure(storageBucketContract.presignPut)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it signs a URL'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.presignPut(
                    input.params.bucketId,
                    input.body
                )
            })
    }

    @Implement(storageBucketContract.cors.get)
    corsGet() {
        return procedure(storageBucketContract.cors.get)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it reads CORS'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return yield* buckets.getCors(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.cors.put)
    corsPut() {
        return procedure(storageBucketContract.cors.put)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it changes CORS'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.putCors(input.params.bucketId, input.body)
            })
    }

    @Implement(storageBucketContract.cors.delete)
    corsDelete() {
        return procedure(storageBucketContract.cors.delete)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it clears CORS'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.deleteCors(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.lifecycle.get)
    lifecycleGet() {
        return procedure(storageBucketContract.lifecycle.get)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it reads lifecycle rules'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return yield* buckets.getLifecycle(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.lifecycle.put)
    lifecyclePut() {
        return procedure(storageBucketContract.lifecycle.put)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it changes lifecycle rules'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.putLifecycle(
                    input.params.bucketId,
                    input.body ?? {}
                )
            })
    }

    @Implement(storageBucketContract.lifecycle.delete)
    lifecycleDelete() {
        return procedure(storageBucketContract.lifecycle.delete)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it clears lifecycle rules'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.deleteLifecycle(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.usage)
    usage() {
        return procedure(storageBucketContract.usage)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it returns usage'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return yield* buckets.usage(
                    input.params.bucketId,
                    input.query.limit
                )
            })
    }

    @Implement(storageBucketContract.measure)
    measure() {
        return procedure(storageBucketContract.measure)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project manage access before it measures a bucket'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                return yield* buckets.measure(input.params.bucketId)
            })
    }

    @Implement(storageBucketContract.measureAll)
    measureAll() {
        return procedure(storageBucketContract.measureAll)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service meters every project, so this is a platform-operator sweep'
                )
            )
            .effect(function* ({ context }) {
                if (!isPlatformOperator(context)) {
                    return yield* Effect.fail(
                        new RuntimeForbidden({
                            reason: 'Metering every bucket requires a platform operator',
                        })
                    )
                }
                const buckets = yield* StorageBucketService
                return yield* buckets.measureAll()
            })
    }

    @Implement(storageBucketContract.health)
    health() {
        return procedure(storageBucketContract.health)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the storage bucket service checks project membership before it probes a bucket'
                )
            )
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                return yield* buckets.health(input.params.bucketId)
            })
    }
}
