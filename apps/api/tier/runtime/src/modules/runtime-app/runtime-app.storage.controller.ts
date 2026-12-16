import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppStorageService } from './runtime-app.storage.service'

const STORAGE_READ_SCOPES = [
    'storage.read',
] as const satisfies readonly RuntimeScope[]
const STORAGE_WRITE_SCOPES = [
    'storage.write',
] as const satisfies readonly RuntimeScope[]

/**
 * Runtime-app storage routes (G03): volumes/object-store view, presigned URL
 * minting and bucket credential lease redemption. Every route resolves the
 * workload's own persisted deployment binding; callers never name a bucket.
 */
@Controller()
export class RuntimeAppStorageController {
    @Implement(runtimeDomainAppContract.storageVolumes)
    storageVolumes() {
        return procedure(runtimeDomainAppContract.storageVolumes)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    STORAGE_READ_SCOPES
                )
                const service = yield* RuntimeAppStorageService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .volumes(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.storagePresignGet)
    storagePresignGet() {
        return procedure(runtimeDomainAppContract.storagePresignGet)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    STORAGE_READ_SCOPES
                )
                const service = yield* RuntimeAppStorageService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .presign(claims, body, 'GET')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.storagePresignPut)
    storagePresignPut() {
        return procedure(runtimeDomainAppContract.storagePresignPut)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    STORAGE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppStorageService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .presign(claims, body, 'PUT')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.storageCredentialRedeem)
    storageCredentialRedeem() {
        return procedure(runtimeDomainAppContract.storageCredentialRedeem)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    STORAGE_WRITE_SCOPES
                )
                const service = yield* RuntimeAppStorageService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input)
                return yield* service
                    .credentialRedeem(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
