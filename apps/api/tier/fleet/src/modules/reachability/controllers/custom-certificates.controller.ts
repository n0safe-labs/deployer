/**
 * Custom Certificates Controller — managed certificate upload/rotation/assignment/revocation
 * and the assignment list. Thin: PEM validation, sealed-key persistence and version history live
 * in `CustomCertificateService`; every change is applied to Traefik's certificate lane via
 * `TlsLaneConfigService`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { reachabilityContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    CustomCertificateService,
    type CustomCertificateFailure,
} from '@deployer/shared/core/modules/domain/certificates/custom-certificate.service'
import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'

import { Edge } from '@/core/access/fleet.resources'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

/** Changing which certificate a host serves is a platform-admin act. */
const EDGE_ADMIN_ROLES = ['superAdmin', 'admin']

/** Translate the certificate service's domain failures into the fleet surface's errors. */
const mapCertificateFailures = <A, R>(
    effect: Effect.Effect<A, CustomCertificateFailure, R>
) =>
    effect.pipe(
        Effect.catchTag('TlsCertificateInvalid', (error) =>
            Effect.fail(new FleetInvalid({ reason: error.reason }))
        ),
        Effect.catchTag('TlsCertificateNotFound', (error) =>
            Effect.fail(new FleetNotFound({ reason: error.publicMessage() }))
        ),
        Effect.catchTag('TlsCertificateConflict', (error) =>
            Effect.fail(new FleetConflict({ reason: error.reason }))
        )
    )

/** Apply the lane and map a missing Traefik volume to the upstream failure the fleet declares. */
const applyTlsLane = Effect.gen(function* () {
    const lane = yield* TlsLaneConfigService
    return yield* lane
        .apply()
        .pipe(
            Effect.catchTag('TlsCertificateVolumeUnavailable', (error) =>
                Effect.fail(
                    new FleetUpstreamFailed({ reason: error.publicMessage() })
                )
            )
        )
})

@Controller()
export class CustomCertificatesController {
    @Implement(reachabilityContract.listTlsCertificates)
    listTlsCertificates() {
        return procedure(reachabilityContract.listTlsCertificates)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .effect(function* () {
                const certificates = yield* CustomCertificateService
                return { certificates: yield* certificates.listCertificates() }
            })
    }

    @Implement(reachabilityContract.uploadTlsCertificate)
    uploadTlsCertificate() {
        return procedure(reachabilityContract.uploadTlsCertificate)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(EDGE_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const certificates = yield* CustomCertificateService
                const uploaded = yield* mapCertificateFailures(
                    certificates.upload({
                        host: input.host,
                        certificateChainPem: input.certificateChainPem,
                        privateKeyPem: input.privateKeyPem,
                        assignHostname: input.assignHostname ?? null,
                        projectDomainId: input.projectDomainId ?? null,
                        createdBy: context.auth.user.id,
                    })
                )
                const applied = yield* applyTlsLane
                return {
                    certificate: uploaded.certificate,
                    assignment: uploaded.assignment,
                    applied,
                }
            })
    }

    @Implement(reachabilityContract.assignTlsCertificate)
    assignTlsCertificate() {
        return procedure(reachabilityContract.assignTlsCertificate)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(EDGE_ADMIN_ROLES))
            .effect(function* ({ input, context }) {
                const certificates = yield* CustomCertificateService
                const result = yield* mapCertificateFailures(
                    certificates.assign({
                        certificateId: input.certificateId,
                        hostname: input.hostname,
                        projectDomainId: input.projectDomainId ?? null,
                        assignedBy: context.auth.user.id,
                    })
                )
                const applied = yield* applyTlsLane
                return { assignment: result.assignment, applied }
            })
    }

    @Implement(reachabilityContract.revokeTlsCertificate)
    revokeTlsCertificate() {
        return procedure(reachabilityContract.revokeTlsCertificate)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(EDGE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const certificates = yield* CustomCertificateService
                const result = yield* mapCertificateFailures(
                    certificates.revoke({
                        certificateId: input.certificateId,
                        reason: input.reason,
                    })
                )
                const applied = yield* applyTlsLane
                return {
                    certificate: result.certificate,
                    removedAssignments: result.removedAssignments,
                    applied,
                }
            })
    }

    @Implement(reachabilityContract.listTlsCertificateAssignments)
    listTlsCertificateAssignments() {
        return procedure(reachabilityContract.listTlsCertificateAssignments)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .effect(function* () {
                const certificates = yield* CustomCertificateService
                return { assignments: yield* certificates.listAssignments() }
            })
    }
}
