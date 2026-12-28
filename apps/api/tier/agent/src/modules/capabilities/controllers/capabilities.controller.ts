import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Option } from 'effect'

import { Correlation } from '@n0safe-labs/effect-core'

import { agentContract } from '@deployer/agent-contracts'
import { sessionOrganizationIdOf } from '@deployer/auth/server/session'
import { accessDelegated, Forbidden, procedure } from '@deployer/nest-effect'
import { requestHeadersOf } from '@deployer/shared/core/modules/auth/orpc/auth-diagnostic'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    currentOrganizationId,
    explicitOrganizationIdOf,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { CapabilityDiscoveryService } from '../services/capability-discovery.service'
import { CapabilityDispatcherService } from '../services/capability-dispatcher.service'

const DELEGATED_REASON =
    'the agent capability boundary authorizes each capability in the dispatcher and every domain service still enforces its own authorization and approval policy'

/** The Agent API capability gateway. Every procedure is authenticated and delegates to the capability services. */
@Controller()
export class CapabilitiesController {
    @Implement(agentContract.capabilities.search)
    search() {
        return procedure(agentContract.capabilities.search)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const discovery = yield* CapabilityDiscoveryService
                return yield* discovery.search(input)
            })
    }

    @Implement(agentContract.capabilities.describe)
    describe() {
        return procedure(agentContract.capabilities.describe)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const discovery = yield* CapabilityDiscoveryService
                return yield* discovery.describe(input)
            })
    }

    @Implement(agentContract.capabilities.invoke)
    invoke() {
        return procedure(agentContract.capabilities.invoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context }) {
                const session = context.auth.requireAuth()
                const authoritativeOrg = sessionOrganizationIdOf(session)
                let organizationId: string
                if (authoritativeOrg !== null) {
                    const headers = requestHeadersOf(context)
                    const explicitOrg =
                        headers === null
                            ? null
                            : explicitOrganizationIdOf(headers)
                    if (
                        explicitOrg !== null &&
                        explicitOrg !== authoritativeOrg
                    ) {
                        return yield* new Forbidden({
                            reason: 'organization header does not match the authenticated session',
                        })
                    }
                    organizationId = authoritativeOrg
                } else {
                    organizationId = currentOrganizationId()
                }
                const correlation = yield* Effect.serviceOption(Correlation)
                const correlationId = Option.isSome(correlation)
                    ? correlation.value.id
                    : undefined
                const dispatcher = yield* CapabilityDispatcherService
                return yield* dispatcher.invoke({
                    input,
                    session,
                    organizationId,
                    ...(correlationId === undefined ? {} : { correlationId }),
                })
            })
    }
}
