/**
 * Certificate Issuance Controller — the reachability checklist, manual ACME DNS-01 issuance and
 * renewal attempt history. Thin: all rules and persistence live in `CertificateIssuanceService`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { reachabilityContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Edge } from '@/core/access/fleet.resources'

import { CertificateIssuanceService } from '../services/certificate-issuance/certificate-issuance.service'

const EDGE_ADMIN_ROLES = ['superAdmin', 'admin']
const PROBE_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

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
