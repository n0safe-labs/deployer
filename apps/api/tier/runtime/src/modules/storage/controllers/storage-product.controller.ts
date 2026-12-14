import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, type Context } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { storageProductContract } from '@deployer/runtime-contracts/modules/storage/index'
import type { StorageBucketView } from '@deployer/runtime-contracts/modules/storage-buckets'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeForbidden } from '../../../core/runtime.errors'
import { StorageBucketService } from '../../deployment/storage/buckets/storage-bucket.service'
import { BucketCredentialsService } from '../services/bucket-credentials.service'
import { BucketPolicyService } from '../services/bucket-policy.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const
const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns project/operator access and every bucket policy and credential rule; the BFF forwards the caller credentials'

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
 * Copied from the bucket controller on purpose: the rule is small, and reaching
 * into the deployment module's controller would couple the two surfaces.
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
 * Object-storage productisation (C08): bucket access policy and credentials.
 *
 * The runtime is the executor and the authorization authority for this surface:
 * every procedure re-checks the caller's project role (or operator role for a
 * platform bucket) beside the data. No response carries the sealed credential.
 */
@Controller()
export class StorageProductController {
    @Implement(storageProductContract.policy.get)
    policyGet() {
        return procedure(storageProductContract.policy.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                const policy = yield* BucketPolicyService
                return yield* policy.get(input.params.bucketId)
            })
    }

    @Implement(storageProductContract.policy.put)
    policyPut() {
        return procedure(storageProductContract.policy.put)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                const policy = yield* BucketPolicyService
                return yield* policy.put(
                    input.params.bucketId,
                    input.body,
                    callerId(context)
                )
            })
    }

    @Implement(storageProductContract.policy.delete)
    policyDelete() {
        return procedure(storageProductContract.policy.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                const policy = yield* BucketPolicyService
                return yield* policy.remove(
                    input.params.bucketId,
                    callerId(context)
                )
            })
    }

    @Implement(storageProductContract.credentials.list)
    credentialsList() {
        return procedure(storageProductContract.credentials.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...READ_ROLES,
                ])
                const credentials = yield* BucketCredentialsService
                return yield* credentials.list(input.params.bucketId)
            })
    }

    @Implement(storageProductContract.credentials.rotate)
    credentialsRotate() {
        return procedure(storageProductContract.credentials.rotate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                const credentials = yield* BucketCredentialsService
                return yield* credentials.rotate(
                    input.params.bucketId,
                    input.body ?? {},
                    callerId(context)
                )
            })
    }

    @Implement(storageProductContract.credentials.revoke)
    credentialsRevoke() {
        return procedure(storageProductContract.credentials.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const buckets = yield* StorageBucketService
                const access = yield* ProjectAccessService
                const bucket = yield* buckets.findById(input.params.bucketId)
                yield* assertBucketAccess(bucket, context, access, [
                    ...MANAGE_ROLES,
                ])
                const credentials = yield* BucketCredentialsService
                return yield* credentials.revoke(
                    input.params.bucketId,
                    input.body
                )
            })
    }
}
