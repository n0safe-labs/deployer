import { Effect } from 'effect'

import type {
    AcmeCertificateSolverInput,
    AcmeCertificateSolverResult,
    AcmeCertificateSolverShape,
} from '../status-domains.port'

export const ACME_SOLVER_DEPENDENCY = 'acme-http-01-solver'
export const ACME_SOLVER_MANUAL_PATH =
    'Install a CA-issued certificate manually in Status page → Custom domains using the public PEM certificate chain; this build has no ACME HTTP-01 challenge solver adapter wired.'

/**
 * Default ACME solver binding: there is no challenge solver adapter in this
 * build (H09 owns the HTTP-01 solver). Every request answers a typed
 * `unavailable` result so the service persists the failed state and throws
 * `StatusDomainAcmeSolverUnavailableError` naming the dependency and manual
 * path — never a fabricated issued certificate.
 */
class AcmeCertificateSolverUnavailableImpl implements AcmeCertificateSolverShape {
    private readonly dependency: string
    private readonly manualPath: string

    constructor(
        options: {
            readonly dependency?: string
            readonly manualPath?: string
        } = {}
    ) {
        this.dependency = options.dependency ?? ACME_SOLVER_DEPENDENCY
        this.manualPath = options.manualPath ?? ACME_SOLVER_MANUAL_PATH
    }

    requestCertificate(
        _input: AcmeCertificateSolverInput
    ): ReturnType<AcmeCertificateSolverShape['requestCertificate']> {
        return Effect.succeed<AcmeCertificateSolverResult>({
            status: 'unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
        })
    }
}

export class AcmeCertificateSolverUnavailable {
    static readonly live = AcmeCertificateSolverUnavailableImpl
}
