import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    fleetDomainAppContract,
    WORKLOAD_ASSERTION_HEADER,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    FleetRuntimeAppService,
    RuntimeAppNotFoundError,
} from './runtime-app.service'
import {
    authenticateDomainAssertion,
    domainAppErrorOptions,
    failDomainAppAuth,
    type DomainAppErrorOptions,
} from './workload-assertion-auth'

const DELEGATION_REASON =
    'the node agent forwards a signed workload delegation assertion; the domain verifies it and serves only the workload own data'

const NOT_FOUND_MESSAGE = 'Requested resource was not found'
const UNAVAILABLE_MESSAGE = 'Domain app resource is unavailable'

function mapServiceError(
    error: unknown,
    errors: {
        readonly NOT_FOUND: (options: DomainAppErrorOptions) => unknown
        readonly UNAVAILABLE: (options: DomainAppErrorOptions) => unknown
    }
): unknown {
    if (error instanceof RuntimeAppNotFoundError) {
        return errors.NOT_FOUND(
            domainAppErrorOptions('NOT_FOUND', error.reason, NOT_FOUND_MESSAGE)
        )
    }
    return errors.UNAVAILABLE(
        domainAppErrorOptions(
            'UNAVAILABLE',
            'domain_unavailable',
            UNAVAILABLE_MESSAGE
        )
    )
}

@Controller()
export class FleetRuntimeAppController {
    @Implement(fleetDomainAppContract.context)
    context() {
        return procedure(fleetDomainAppContract.context)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'fleet',
                    requiredScopes: [],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const service = yield* FleetRuntimeAppService
                return yield* service.context(auth.claims)
            })
    }

    @Implement(fleetDomainAppContract.node)
    node() {
        return procedure(fleetDomainAppContract.node)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'fleet',
                    requiredScopes: ['identity'],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const service = yield* FleetRuntimeAppService
                return yield* service
                    .node(auth.claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, errors)
                        )
                    )
            })
    }
}
