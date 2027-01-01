/**
 * Certificate Issuance Controller — the reachability checklist, manual ACME DNS-01 issuance and
 * renewal attempt history. Thin: all rules and persistence live in `CertificateIssuanceService`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { reachabilityContract } from '@deployer/fleet-contracts'
import {
    accessDelegated,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Edge } from '@/core/access/fleet.resources'

import { CertificateIssuanceService } from '../services/certificate-issuance/certificate-issuance.service'

const EDGE_ADMIN_ROLES = ['superAdmin', 'admin']
const PROBE_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * `provisionCertificate` is a service-to-service door: the runtime's deployment
 * workflow (and the route sync that precedes it) requests the certificate when a
 * service's domain mapping asks for TLS. The calling service is authenticated by
 * its signed system-actor claim; the domain module itself decides `sslEnabled`
 * and only calls when the primary mapping wants TLS.
 */
const PROVISION_DELEGATION =
    'runtime requests per-domain TLS provisioning as the system; the signed system-actor claim is verified here and the certificate pipeline owns every rule and refusal'

type AttemptsQuery = {
    readonly host?: string
    readonly limit?: number
}

@Controller()
export class CertificateIssuanceController {
    @Implement(reachabilityContract.checkCertificateReachability)
    checkCertificateReachability() {
        return procedure(reachabilityContract.checkCertificateReachability)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(PROBE_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const issuance = yield* CertificateIssuanceService
                return yield* issuance.checkReachability({
                    domain: input.domain,
                    dnsProviderId: input.dnsProviderId ?? null,
                })
            })
    }

    @Implement(reachabilityContract.issueCertificate)
    issueCertificate() {
        return procedure(reachabilityContract.issueCertificate)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(EDGE_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const issuance = yield* CertificateIssuanceService
                return yield* issuance.issue(
                    {
                        domain: input.domain,
                        wildcard: input.wildcard,
                        dnsProviderId: input.dnsProviderId ?? null,
                    },
                    {
                        trigger: 'manual',
                        createdBy: context.auth.user.id,
                    }
                )
            })
    }

    @Implement(reachabilityContract.provisionCertificate)
    provisionCertificate() {
        return procedure(reachabilityContract.provisionCertificate)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(PROVISION_DELEGATION))
            .effect(function* ({ input }) {
                const issuance = yield* CertificateIssuanceService
                return yield* issuance.issue(
                    {
                        domain: input.domain,
                        wildcard: input.wildcard,
                        dnsProviderId: input.dnsProviderId ?? null,
                    },
                    { trigger: 'auto', createdBy: null }
                )
            })
    }

    @Implement(reachabilityContract.listCertificateRenewalAttempts)
    listCertificateRenewalAttempts() {
        return procedure(reachabilityContract.listCertificateRenewalAttempts)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .use(requirePlatformRole(PROBE_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const issuance = yield* CertificateIssuanceService
                const wrapped = input as unknown as {
                    readonly query?: AttemptsQuery
                    readonly host?: string
                    readonly limit?: number
                }
                const query: AttemptsQuery = wrapped.query ?? {
                    host: wrapped.host,
                    limit: wrapped.limit,
                }
                return yield* issuance.listAttempts(query)
            })
    }
}
