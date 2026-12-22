import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    domainAppSecretBindContract,
    domainAppSecretRevokeContract,
    domainAppSecretWriteContract,
    type RuntimeScope,
    type RuntimeSecretBindInput,
    type RuntimeSecretRevokeInput,
    type RuntimeSecretWriteInput,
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
import { RuntimeSecretWriteService } from './runtime-app.secret-write.service'

const SECRETS_WRITE_SCOPES = [
    'secrets.write',
] as const satisfies readonly RuntimeScope[]

/**
 * H03 runtime-domain routes for workload app-owned secrets: write/rotate the
 * sealed value, bind it to the workload with a read lease, and revoke it.
 */
@Controller()
export class RuntimeSecretWriteController {
    @Implement(domainAppSecretWriteContract)
    secretWrite() {
        return procedure(domainAppSecretWriteContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SECRETS_WRITE_SCOPES
                )
                const service = yield* RuntimeSecretWriteService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .write(claims, bodyOf(input) as RuntimeSecretWriteInput)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSecretBindContract)
    secretBind() {
        return procedure(domainAppSecretBindContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SECRETS_WRITE_SCOPES
                )
                const service = yield* RuntimeSecretWriteService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .bind(claims, bodyOf(input) as RuntimeSecretBindInput)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSecretRevokeContract)
    secretRevoke() {
        return procedure(domainAppSecretRevokeContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SECRETS_WRITE_SCOPES
                )
                const service = yield* RuntimeSecretWriteService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .revoke(claims, bodyOf(input) as RuntimeSecretRevokeInput)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
