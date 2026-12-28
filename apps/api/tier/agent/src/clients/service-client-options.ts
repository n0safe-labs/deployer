import type { ApiServiceName } from '@deployer/env'
import type { ServiceClientOptions } from '@deployer/service-client'
import { serviceAuthHeaders } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'

import { serviceOrigin } from './service-origin'

/**
 * How the Agent API reaches its domain services: direct internal origins from
 * the shared catalog, with the caller's credentials and an audience-bound claim
 * minted per outgoing leg. The registry itself is the canonical shared
 * `ServiceClientRegistry` (see `ServiceClientModule.forRoot(...)`).
 */
export const agentServiceClientOptions: ServiceClientOptions<ApiServiceName> = {
    resolveOrigin: serviceOrigin,
    headers: (service) => serviceAuthHeaders(service),
}
