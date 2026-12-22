import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AcmeCertificateSolverPort } from './status-domains.port'
import { StatusDomainsModule } from './status-domains.module'

type ProviderEntry = {
    readonly provide?: unknown
    readonly useFactory?: (...args: never[]) => unknown
}

function providerFor(token: unknown): ProviderEntry | undefined {
    const providers = Reflect.getMetadata('providers', StatusDomainsModule) as
        readonly ProviderEntry[] | undefined
    return providers?.find((entry) => entry.provide === token)
}

describe('StatusDomainsModule live wiring', () => {
    it('binds the ACME solver port to the H09 HTTP-01 adapter over fleet with caller credentials and idempotency key', async () => {
        const provider = providerFor(AcmeCertificateSolverPort)
        expect(provider?.useFactory).toBeTypeOf('function')
        const start = vi.fn(() =>
            Effect.succeed({
                id: 'order-1',
                status: 'valid',
                certificatePem:
                    '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
            })
        )
        const effectFor = vi.fn(() => ({ start, retry: vi.fn() }))
        const solver = provider?.useFactory?.({ effectFor } as never) as {
            readonly requestCertificate: (input: {
                domainId: string
                hostname: string
                challengeName: string
                challengeToken: string
            }) => Effect.Effect<unknown>
        }
        const result = await Effect.runPromise(
            solver.requestCertificate({
                domainId: 'domain-1',
                hostname: 'status.example.test',
                challengeName: '_deployer-verify.status.example.test',
                challengeToken: 'deployer-status-verify=abc',
            })
        )
        expect(result).toEqual({
            status: 'issued',
            certificatePem:
                '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
        })
        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(start).toHaveBeenCalledWith({
            idempotencyKey: 'status-page-domain:domain-1',
            domains: ['status.example.test'],
            hostname: 'status.example.test',
            ownerKind: 'status_page_custom_domain',
            ownerId: 'domain-1',
        })
    })
})
