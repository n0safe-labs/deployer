import { Effect } from 'effect'

import type { AcmeHttp01OrderView } from '@deployer/bff-contracts/modules/acme-http01/schemas'
import { acmeHttp01Contract as fleetAcmeHttp01Contract } from '@deployer/fleet-contracts/modules/acme-http01/contracts'

import type { ServiceClientRegistry } from '@/clients/service-registry'

export const STATUS_DOMAIN_ACME_DEPENDENCY = 'acme-http-01-solver'
export const STATUS_DOMAIN_ACME_MANUAL_PATH =
    'Retry the certificate request from Status page → Custom domains after the ACME HTTP-01 dependency is available, or install a CA-issued certificate manually.'

/**
 * Structural mirror of H10's `AcmeCertificateSolverInput` / `Result` /
 * `Shape` (`apps/api/tier/bff/src/modules/status-domains/status-domains.port.ts`).
 * This module never imports or edits H10 files; H10 can bind this adapter to
 * its `AcmeCertificateSolverPort` as shown in the integration snippet.
 */
export type StatusPageCustomDomainAcmeInput = {
    readonly domainId: string
    readonly hostname: string
    readonly challengeName: string
    readonly challengeToken: string
}

export type StatusPageCustomDomainAcmeCertificate = {
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date | string
    readonly notAfter: Date | string
    readonly sans: readonly string[]
}

export type StatusPageCustomDomainAcmeResult =
    | { readonly status: 'issued'; readonly certificatePem: string }
    | {
          readonly status: 'issued'
          readonly certificate: StatusPageCustomDomainAcmeCertificate
      }
    | { readonly status: 'pending'; readonly detail: string | null }
    | { readonly status: 'failed'; readonly detail: string }
    | {
          readonly status: 'unavailable'
          readonly dependency: string
          readonly manualPath: string
      }

export type StatusPageCustomDomainAcmeShape = {
    readonly requestCertificate: (
        input: StatusPageCustomDomainAcmeInput
    ) => Effect.Effect<StatusPageCustomDomainAcmeResult>
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object'
        ? (value as Record<string, unknown>)
        : null
}

function dataOf(error: unknown): Record<string, unknown> {
    const record = asRecord(error)
    const publicData =
        record !== null && typeof record.publicData === 'function'
            ? (record.publicData as () => unknown)()
            : undefined
    return asRecord(publicData) ?? asRecord(record?.data) ?? record ?? {}
}

function stringField(
    data: Record<string, unknown>,
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = data[key] ?? record?.[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

type ParsedRefusal = {
    readonly code: string
    readonly detail: string
    readonly dependency: string | null
    readonly manualPath: string | null
}

function trimmedOrNull(value: string | undefined): string | null {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed.length === 0 ? null : trimmed
}

function parseRefusalMessage(message: string | null): ParsedRefusal | null {
    if (message === null) return null
    const match =
        /^ACME HTTP-01\s+([A-Za-z0-9_.:-]+):\s*([\s\S]*?)(?:\s*\[dependency:\s*([\s\S]*?);\s*manual path:\s*([\s\S]*?)\])?\s*$/.exec(
            message.trim()
        )
    const code = match?.[1]?.trim()
    if (code === undefined || code.length === 0 || match === null) return null
    return {
        code,
        detail: (match[2] ?? '').trim(),
        dependency: trimmedOrNull(match[3]),
        manualPath: trimmedOrNull(match[4]),
    }
}

function sanitizeDetail(value: string, maxLength = 900): string {
    const redacted = value
        .replace(
            /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
            '[redacted private key]'
        )
        .replace(
            /(account[_-]?key|private[_-]?key|authorization)\s*[:=]\s*\S+/gi,
            '$1=[redacted]'
        )
        .replace(/\s+/g, ' ')
        .trim()
    return redacted.length <= maxLength
        ? redacted
        : `${redacted.slice(0, maxLength - 3)}...`
}

function refusalIndicatesUnavailable(code: string): boolean {
    return (
        code === 'challenge_service_unavailable' ||
        code === 'account_unavailable' ||
        /unavailable/i.test(code) ||
        /dependency_missing/i.test(code)
    )
}

function mapFailure(error: unknown): StatusPageCustomDomainAcmeResult {
    const record = asRecord(error)
    const data = dataOf(error)
    const tag =
        stringField(data, record, '_tag') ?? stringField(data, record, 'name')
    const rawCode = stringField(data, record, 'code')
    const rawMessage =
        error instanceof Error
            ? error.message
            : (stringField(data, record, 'message') ??
              stringField(data, record, 'detail'))
    const parsed = parseRefusalMessage(rawMessage)
    const structuredRefusalCode = stringField(data, record, 'refusalCode')
    const structuredCode =
        rawCode !== null &&
        rawCode !== 'FAILED_DEPENDENCY' &&
        rawCode !== 'acme_http01_refused'
            ? rawCode
            : null
    const refusalCode = structuredRefusalCode ?? parsed?.code ?? structuredCode
    const dependency =
        stringField(data, record, 'dependency') ??
        parsed?.dependency ??
        STATUS_DOMAIN_ACME_DEPENDENCY
    const manualPath =
        stringField(data, record, 'manualPath') ??
        parsed?.manualPath ??
        STATUS_DOMAIN_ACME_MANUAL_PATH
    const detail =
        stringField(data, record, 'detail') ??
        parsed?.detail ??
        rawMessage ??
        'ACME HTTP-01 issuance failed.'
    const unavailable =
        refusalCode !== null
            ? refusalIndicatesUnavailable(refusalCode)
            : rawCode === 'FAILED_DEPENDENCY' ||
              rawCode === 'dependency_missing' ||
              tag === 'AcmeCertificateSolverUnavailableError' ||
              (rawCode !== null && /unavailable/i.test(rawCode)) ||
              record?.status === 424 ||
              (tag !== null && /dependency_missing|unavailable/i.test(tag))
    if (unavailable) {
        return {
            status: 'unavailable',
            dependency: sanitizeDetail(dependency, 200),
            manualPath: sanitizeDetail(manualPath, 500),
        }
    }
    if (refusalCode !== null || tag === 'AcmeHttp01Refused') {
        const boundedDetail = sanitizeDetail(detail)
        const failedDetail =
            refusalCode === null
                ? boundedDetail
                : `ACME HTTP-01 ${refusalCode}: ${boundedDetail} [dependency: ${sanitizeDetail(dependency, 200)}; manual path: ${sanitizeDetail(manualPath, 500)}]`
        return { status: 'failed', detail: failedDetail }
    }
    return { status: 'failed', detail: sanitizeDetail(detail) }
}

/**
 * H10 status-page custom-domain TLS adapter.
 *
 * Calls fleet's persisted order API through the BFF client registry with the
 * caller's forwarded identity/tenant (credentials never come from input). A
 * `valid` order with its public certificate chain maps to `issued`; an active
 * order maps to `pending`; missing challenge/dependency refusals map to
 * `unavailable` with dependency + manual path; every other refusal maps to
 * `failed` with a redacted detail. A stored terminal failed order is retried
 * once on the next operator request (no duplicate active orders; fleet's active
 * hostname/idempotency indexes enforce that).
 */
export class StatusPageCustomDomainAcmeAdapter implements StatusPageCustomDomainAcmeShape {
    constructor(
        private readonly clients: Pick<ServiceClientRegistry, 'effectFor'>
    ) {}

    requestCertificate(
        input: StatusPageCustomDomainAcmeInput
    ): ReturnType<StatusPageCustomDomainAcmeShape['requestCertificate']> {
        const clients = this.clients
        const fromView = (
            view: AcmeHttp01OrderView,
            allowRetry: boolean
        ): Effect.Effect<StatusPageCustomDomainAcmeResult> => {
            if (view.status === 'valid') {
                if (
                    typeof view.certificatePem === 'string' &&
                    view.certificatePem.length > 0
                ) {
                    return Effect.succeed({
                        status: 'issued',
                        certificatePem: view.certificatePem,
                    })
                }
                return Effect.succeed({
                    status: 'failed',
                    detail: 'The ACME order became valid without a public certificate.',
                })
            }
            if (
                view.status === 'pending' ||
                view.status === 'ready' ||
                view.status === 'processing'
            ) {
                return Effect.succeed({
                    status: 'pending',
                    detail: `ACME HTTP-01 order ${view.id} is ${view.status} at checkpoint ${view.checkpoint}. Resume it from Certificates after the challenge is available.`,
                })
            }
            if (allowRetry) {
                return Effect.matchEffect(
                    clients
                        .effectFor('fleet', fleetAcmeHttp01Contract)
                        .retry({ params: { id: view.id }, body: {} }),
                    {
                        onFailure: (error) => Effect.succeed(mapFailure(error)),
                        onSuccess: (retried) => fromView(retried, false),
                    }
                )
            }
            return Effect.succeed({
                status: 'failed',
                detail:
                    view.refusalDetail ??
                    view.error ??
                    `ACME HTTP-01 order ${view.id} ended ${view.status}.`,
            })
        }

        return Effect.gen(function* () {
            const orders = clients.effectFor('fleet', fleetAcmeHttp01Contract)
            const started = yield* Effect.matchEffect(
                orders.start({
                    idempotencyKey: `status-page-domain:${input.domainId}`,
                    domains: [input.hostname],
                    hostname: input.hostname,
                    ownerKind: 'status_page_custom_domain',
                    ownerId: input.domainId,
                }),
                {
                    onFailure: (error) => Effect.succeed(mapFailure(error)),
                    onSuccess: (view) => fromView(view, true),
                }
            )
            return started
        })
    }
}

export function createStatusPageCustomDomainAcmeAdapter(
    clients: Pick<ServiceClientRegistry, 'effectFor'>
): StatusPageCustomDomainAcmeShape {
    return new StatusPageCustomDomainAcmeAdapter(clients)
}
