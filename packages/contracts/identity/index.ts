// Public surface of @deployer/identity-contracts.
//
// Owned by the identity service: the service serves these procedures and
// nothing else, so the contract cannot drift from the implementation. The BFF
// composes this into its public router.

export * from './modules/analytics'
export * from './modules/api-key'
export * from './modules/approval'
export * from './modules/audit'
export * from './modules/authz-catalogue'
export * from './modules/elevation'
export * from './modules/guardrail'
export * from './modules/invitation'
export * from './modules/organization'
export * from './modules/role'
export * from './modules/security'
export * from './modules/step-up'
export * from './modules/push'
export * from './modules/sso'
export * from './modules/user'

// Convenience input/output aliases derived from the user contracts.
export * from './types'

import { oc } from '@orpc/contract'

import { analyticsContract } from './modules/analytics'
import { apiKeyContract } from './modules/api-key'
import { approvalContract } from './modules/approval'
import { auditContract } from './modules/audit'
import { elevationContract } from './modules/elevation'
import { guardrailContract } from './modules/guardrail'
import { invitationContract } from './modules/invitation'
import { organizationContract } from './modules/organization'
import { pushContract } from './modules/push'
import { roleContract } from './modules/role'
import { securityContract } from './modules/security'
import { ssoContract } from './modules/sso'
import { stepUpContract } from './modules/step-up'
import { userContract } from './modules/user'

/**
 * The WHOLE identity service, as one contract.
 *
 * ── WHY THIS EXISTS BESIDE THE PER-DOMAIN ROUTERS ───────────────────────────
 * A per-domain router (`userContract`, `analyticsContract`, …) is what the service
 * IMPLEMENTS. This is what a CLIENT binds: naming one contract for a service means a
 * caller cannot pair the wrong domain with the wrong service, and `BaseClient` can
 * hoist every procedure to the root from it.
 *
 * The keys are the namespaces the platform already uses, so a nested path
 * (`identity.user.findById`) stays valid and matches the HTTP route.
 */
export const identityContract = oc.router({
    analytics: analyticsContract,
    apiKey: apiKeyContract,
    approval: approvalContract,
    audit: auditContract,
    elevation: elevationContract,
    guardrail: guardrailContract,
    invitation: invitationContract,
    organization: organizationContract,
    role: roleContract,
    security: securityContract,
    sso: ssoContract,
    stepUp: stepUpContract,
    push: pushContract,
    user: userContract,
})

export type IdentityContract = typeof identityContract
