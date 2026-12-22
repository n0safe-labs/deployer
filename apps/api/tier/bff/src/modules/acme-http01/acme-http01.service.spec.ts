import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { AcmeHttp01OrderView } from '@deployer/bff-contracts/modules/acme-http01/schemas'

import type { ServiceClientRegistry } from '@/clients/service-registry'

import { AcmeHttp01ClientsPort } from './acme-http01.clients.port'
import { AcmeHttp01Service } from './acme-http01.service'
import {
    StatusPageCustomDomainAcmeAdapter,
    createStatusPageCustomDomainAcmeAdapter,
} from './status-page-custom-domain.adapter'

function order(
    overrides: Partial<AcmeHttp01OrderView> = {}
): AcmeHttp01OrderView {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        ownerKind: 'status_page_custom_domain',
        ownerId: 'domain-1',
        idempotencyKey: 'key-1',
        hostname: 'status.example.com',
        domains: ['status.example.com'],
        accountId: '11111111-1111-4111-8111-111111111111',
        orderUrl: 'https://ca.test/order/1',
        authzUrl: 'https://ca.test/authz/1',
        challengeUrl: 'https://ca.test/challenge/1',
        finalizeUrl: 'https://ca.test/finalize/1',
        certificateUrl: 'https://ca.test/cert/1',
        status: 'valid',
        checkpoint: 'completed',
        attemptCount: 4,
        retryAfter: null,
        backoffUntil: null,
        expiresAt: null,
        refusalCode: null,
        refusalDependency: null,
        refusalDetail: null,
        error: null,
        certificateSubject: 'CN=status.example.com',
        certificateIssuer: 'CN=Test CA',
        certificateSerial: '01',
        certificateFingerprintSha256: 'a'.repeat(64),
        certificateNotBefore: '2026-12-16T00:00:00.000Z',
        certificateNotAfter: '2028-11-15T00:00:00.000Z',
        certificateSans: ['status.example.com'],
        certificatePem:
            '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
        certificateIssuedAt: '2026-12-16T10:00:00.000Z',
        runMetadata: {},
        startedAt: '2026-12-16T10:00:00.000Z',
        completedAt: '2026-12-16T10:00:01.000Z',
        createdAt: '2026-12-16T10:00:00.000Z',
        updatedAt: '2026-12-16T10:00:01.000Z',
        ...overrides,
    }
}

function fleetClients(overrides: Record<string, unknown> = {}) {
    const fleet = {
        start: vi.fn(() => Effect.succeed(order())),
        resume: vi.fn(() => Effect.succeed(order())),
        status: vi.fn(() => Effect.succeed(order())),
        list: vi.fn(() => Effect.succeed({ orders: [order()] })),
        cancel: vi.fn(() =>
            Effect.succeed(
                order({ status: 'failed', refusalCode: 'cancelled' })
            )
        ),
        retry: vi.fn(() => Effect.succeed(order())),
        attempts: vi.fn(() => Effect.succeed({ attempts: [] })),
        ...overrides,
    }
    const effectFor = vi.fn(() => fleet)
    return { fleet, effectFor }
}

type AdapterClients = Pick<ServiceClientRegistry, 'effectFor'>

function adapterClients(effectFor: ReturnType<typeof vi.fn>): AdapterClients {
    return { effectFor } as unknown as AdapterClients
}

function run<A, E>(
    effect: Effect.Effect<A, E, AcmeHttp01ClientsPort>,
    effectFor: ReturnType<typeof vi.fn>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(AcmeHttp01ClientsPort, {
                effectFor,
            } as never)
        )
    )
}

describe('BFF AcmeHttp01Service delegates to fleet with caller credentials', () => {
    it('calls service clients via effectFor("fleet", contract) for every procedure', async () => {
        const { fleet, effectFor } = fleetClients()
        const service = new AcmeHttp01Service.live()
        const input = {
            idempotencyKey: 'key-1',
            domains: ['status.example.com'],
            hostname: 'status.example.com',
            ownerKind: 'status_page_custom_domain' as const,
            ownerId: 'domain-1',
        }
        const started = await run(service.start(input), effectFor)
        expect(started.id).toBe(order().id)
        expect(fleet.start).toHaveBeenCalledWith(input)

        await run(service.resume(order().id), effectFor)
        expect(fleet.resume).toHaveBeenCalledWith({
            params: { id: order().id },
        })
        await run(service.status(order().id), effectFor)
        expect(fleet.status).toHaveBeenCalledWith({
            params: { id: order().id },
        })
        await run(service.list({ status: 'valid', limit: 10 }), effectFor)
        expect(fleet.list).toHaveBeenCalledWith({
            query: { status: 'valid', limit: 10 },
        })
        await run(service.cancel(order().id, { reason: 'stop' }), effectFor)
        expect(fleet.cancel).toHaveBeenCalledWith({
            params: { id: order().id },
            body: { reason: 'stop' },
        })
        await run(service.retry(order().id), effectFor)
        expect(fleet.retry).toHaveBeenCalledWith({
            params: { id: order().id },
            body: {},
        })
        await run(service.attempts(order().id), effectFor)
        expect(fleet.attempts).toHaveBeenCalledWith({
            params: { id: order().id },
        })
        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(effectFor).toHaveBeenCalledTimes(7)
    })
})

describe('StatusPageCustomDomainAcmeAdapter H10 seam', () => {
    const input = {
        domainId: 'domain-1',
        hostname: 'status.example.com',
        challengeName: '_deployer-verify.status.example.com',
        challengeToken: 'ownership-token',
    }

    it('maps a valid fleet order to issued certificatePem and passes owner/idempotency scope', async () => {
        const { fleet, effectFor } = fleetClients()
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result).toEqual({
            status: 'issued',
            certificatePem: order().certificatePem,
        })
        expect(fleet.start).toHaveBeenCalledWith({
            idempotencyKey: 'status-page-domain:domain-1',
            domains: ['status.example.com'],
            hostname: 'status.example.com',
            ownerKind: 'status_page_custom_domain',
            ownerId: 'domain-1',
        })
        expect(fleet.start).toHaveBeenCalledTimes(1)
        expect(fleet.retry).not.toHaveBeenCalled()
        expect(
            createStatusPageCustomDomainAcmeAdapter(adapterClients(effectFor))
                .requestCertificate
        ).toBeTypeOf('function')
    })

    it('maps an active order to pending', async () => {
        const { effectFor } = fleetClients({
            start: vi.fn(() =>
                Effect.succeed(
                    order({
                        status: 'processing',
                        checkpoint: 'challenge_responded',
                        certificatePem: null,
                    })
                )
            ),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result.status).toBe('pending')
        expect(result.status === 'pending' && result.detail).toContain(
            'processing'
        )
    })

    it('maps a missing challenge dependency refusal to unavailable with dependency and manual path', async () => {
        const failure = Object.assign(
            new Error('challenge service unavailable'),
            {
                _tag: 'AcmeHttp01Refused',
                code: 'challenge_service_unavailable',
                dependency: 'HTTP-01 challenge handler',
                manualPath: 'Bind a handler and retry, or install manually.',
                detail: 'challenge service unavailable',
            }
        )
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result).toEqual({
            status: 'unavailable',
            dependency: 'HTTP-01 challenge handler',
            manualPath: 'Bind a handler and retry, or install manually.',
        })
    })

    it('maps an oRPC FAILED_DEPENDENCY refusal to unavailable', async () => {
        const failure = Object.assign(new Error('Dependency missing'), {
            code: 'FAILED_DEPENDENCY',
            status: 424,
            data: {
                code: 'FAILED_DEPENDENCY',
                dependency: 'ACME CA (https://ca.test/directory)',
                manualPath: 'Retry or install manually.',
            },
        })
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result).toEqual({
            status: 'unavailable',
            dependency: 'ACME CA (https://ca.test/directory)',
            manualPath: 'Retry or install manually.',
        })
    })

    it('maps a generic refusal/conflict to failed with redacted detail', async () => {
        const failure = Object.assign(
            new Error(
                'ACME HTTP-01 acme_challenge_failed: challenge rejected [dependency: ACME CA; manual path: install manually]'
            ),
            {
                _tag: 'AcmeHttp01Refused',
                code: 'acme_challenge_failed',
                dependency: 'ACME CA',
                manualPath: 'install manually',
                detail: 'challenge rejected',
            }
        )
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result.status).toBe('failed')
        expect(result.status === 'failed' && result.detail).toContain(
            'acme_challenge_failed'
        )
        expect(result.status === 'failed' && result.detail).not.toContain(
            'PRIVATE KEY'
        )
    })

    it('parses a real-wire FAILED_DEPENDENCY acme_challenge_failed refusal to failed with code and dependency', async () => {
        const message =
            'ACME HTTP-01 acme_challenge_failed: challenge rejected [dependency: ACME CA (https://ca.test/directory); manual path: Retry or install manually.]'
        const failure = Object.assign(new Error(message), {
            code: 'FAILED_DEPENDENCY',
            status: 424,
            data: {
                statusCode: 424,
                code: 'FAILED_DEPENDENCY',
                message,
                orpcCode: 'FAILED_DEPENDENCY',
            },
        })
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result.status).toBe('failed')
        if (result.status === 'failed') {
            expect(result.detail).toContain('acme_challenge_failed')
            expect(result.detail).toContain('challenge rejected')
            expect(result.detail).toContain(
                'ACME CA (https://ca.test/directory)'
            )
            expect(result.detail).toContain('Retry or install manually.')
            expect(result.detail.match(/ACME HTTP-01/g)).toHaveLength(1)
        }
    })

    it('parses a real-wire wildcard_requires_dns01 refusal to failed, not unavailable', async () => {
        const message =
            'ACME HTTP-01 wildcard_requires_dns01: Wildcard domain *.example.com requires DNS-01; HTTP-01 cannot validate wildcard identifiers. [dependency: DNS-01; manual path: Use DNS-01 or install a manual certificate.]'
        const failure = Object.assign(new Error(message), {
            code: 'FAILED_DEPENDENCY',
            status: 424,
            data: {
                statusCode: 424,
                code: 'FAILED_DEPENDENCY',
                message,
                orpcCode: 'FAILED_DEPENDENCY',
            },
        })
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result.status).toBe('failed')
        if (result.status === 'failed') {
            expect(result.detail).toContain('wildcard_requires_dns01')
            expect(result.detail).toContain('DNS-01')
        }
    })

    it('parses a real-wire challenge_service_unavailable refusal to unavailable with dependency and manual path', async () => {
        const message =
            'ACME HTTP-01 challenge_service_unavailable: challenge service unavailable [dependency: HTTP-01 challenge handler; manual path: Bind a handler and retry, or install manually.]'
        const failure = Object.assign(new Error(message), {
            code: 'FAILED_DEPENDENCY',
            status: 424,
            data: {
                statusCode: 424,
                code: 'FAILED_DEPENDENCY',
                message,
                orpcCode: 'FAILED_DEPENDENCY',
            },
        })
        const { effectFor } = fleetClients({
            start: vi.fn(() => Effect.fail(failure)),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result).toEqual({
            status: 'unavailable',
            dependency: 'HTTP-01 challenge handler',
            manualPath: 'Bind a handler and retry, or install manually.',
        })
    })

    it('retries a stored terminal failed order once on the next request', async () => {
        const failed = order({
            status: 'failed',
            checkpoint: 'finalized',
            refusalCode: 'acme_challenge_failed',
            refusalDetail: 'challenge rejected',
            certificatePem: null,
        })
        const { fleet, effectFor } = fleetClients({
            start: vi.fn(() => Effect.succeed(failed)),
            retry: vi.fn(() => Effect.succeed(order())),
        })
        const adapter = new StatusPageCustomDomainAcmeAdapter(
            adapterClients(effectFor)
        )
        const result = await Effect.runPromise(
            adapter.requestCertificate(input)
        )
        expect(result.status).toBe('issued')
        expect(fleet.retry).toHaveBeenCalledWith({
            params: { id: failed.id },
            body: {},
        })
    })
})
