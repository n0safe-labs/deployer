import { Context, type Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import type { AcmeHttp01Repository } from './acme-http01.repository'

export const HTTP01_CHALLENGE_PATH_PREFIX = '/.well-known/acme-challenge/'

export type Http01ChallengeHttpResponse = {
    readonly status: 200 | 404
    readonly body: string
    readonly contentType: string
    readonly headers: Readonly<Record<string, string>>
}

export type Http01ChallengeLookupInput = {
    readonly token: string
    readonly hostname: string
    /** Injectable clock for deterministic handler tests. */
    readonly now?: Date
}

/**
 * Serves an active HTTP-01 challenge token for a matching hostname.
 *
 * The live implementation reads the persisted challenge table and answers the
 * exact key authorization with HTTP 200 only when `status = 'active'`, the
 * expiry is in the future and the hostname matches the challenge domain. Every
 * other case returns the same generic 404 body so callers cannot enumerate
 * tokens.
 */
export class Http01ChallengeHandlerPort extends Context.Service<
    Http01ChallengeHandlerPort,
    {
        readonly handle: (
            input: Http01ChallengeLookupInput
        ) => Effect.Effect<
            Http01ChallengeHttpResponse,
            StorageFailure,
            AcmeHttp01Repository | DatabasePort
        >
    }
>()('fleet/Http01ChallengeHandlerPort') {}

export type AcmeHttp01ReachabilityProbeInput = {
    readonly hostname: string
    readonly token: string
    readonly keyAuthorization: string
}

export type AcmeHttp01ReachabilityProbeResult = {
    readonly ok: boolean
    readonly detail?: string
}

/**
 * Optional pre-respond reachability/probe port.
 *
 * When bound, the solver probes that `http://<hostname>/.well-known/acme-challenge/<token>`
 * returns the exact key authorization before telling the CA to validate. A
 * failing probe is a persisted typed refusal. When absent and the runtime does
 * not require it, the solver proceeds to the CA without inventing a probe.
 */
export class AcmeHttp01ReachabilityProbePort extends Context.Service<
    AcmeHttp01ReachabilityProbePort,
    {
        readonly probe: (
            input: AcmeHttp01ReachabilityProbeInput
        ) => Effect.Effect<AcmeHttp01ReachabilityProbeResult, unknown>
    }
>()('fleet/AcmeHttp01ReachabilityProbePort') {}

export const ACME_HTTP01_ISSUER_DEPENDENCY = 'acme-http-01-solver'
export const ACME_HTTP01_ISSUER_MANUAL_PATH =
    'Retry the ACME HTTP-01 order from Certificates, or install a CA-issued certificate manually in Status page → Custom domains.'

export type AcmeHttp01IssuerInput = {
    readonly ownerKind: 'status_page_custom_domain' | 'custom_certificate'
    readonly ownerId: string
    readonly hostname: string
    readonly domains?: readonly string[]
    readonly contactEmail?: string
    readonly directoryUrl?: string
    readonly idempotencyKey?: string
}

export type AcmeHttp01IssuerCertificate = {
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date
    readonly notAfter: Date
    readonly sans: readonly string[]
}

export type AcmeHttp01IssuerResult =
    | {
          readonly status: 'issued'
          readonly certificatePem: string
          readonly certificate: AcmeHttp01IssuerCertificate
      }
    | { readonly status: 'pending'; readonly detail: string | null }
    | { readonly status: 'failed'; readonly detail: string }
    | {
          readonly status: 'unavailable'
          readonly dependency: string
          readonly manualPath: string
      }

/**
 * Typed seam for H10 status-page custom-domain TLS issuance.
 *
 * H10's BFF-owned `AcmeCertificateSolverPort` can bind to the BFF adapter
 * (`StatusPageCustomDomainAcmeAdapter` in the acme-http01 BFF module) which
 * calls the fleet order API with the same shape. No H10 file is imported or
 * modified by this module.
 */
export type AcmeHttp01IssuerPort = {
    readonly requestCertificate: (
        input: AcmeHttp01IssuerInput
    ) => Effect.Effect<AcmeHttp01IssuerResult>
}
