import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    SYSTEM_ACTOR_HEADER,
    verifySystemActorClaim,
} from '../auth/system-actor/system-actor'
import { StorageFailure } from '../database/storage'
import {
    ACTIVE_ORGANIZATION_HEADER,
    runWithTenant,
} from '../tenant/tenant-context'

import {
    identityInternalReadsContract,
    PeerReads,
    peerReadSourceFromEnv,
    requirePeerReads,
} from './peer-reads'

import type { ServiceClientRegistry } from '../../../server/service-client/service-client'
import type { PlatformSecretShape } from '../auth/orpc/secrets'

const SECRET = 'platform-secret-gen-1'
const ORGANIZATION_ID = 'org-peer-reads'

const secretOf = (value: string | null): PlatformSecretShape => ({
    get: () => Effect.succeed(value),
    accepted: () => Effect.succeed(value === null ? [] : [value]),
})

function harness() {
    const userByEmail = vi.fn(() => Effect.succeed({ userId: 'user-1' }))
    const bindEffectWithHeaders = vi.fn(
        (
            _service: string,
            _contract: unknown,
            _headers: () => Record<string, string>
        ) => ({ userByEmail })
    )
    const services = {
        bindEffectWithHeaders,
    } as unknown as Pick<ServiceClientRegistry, 'bindEffectWithHeaders'>
    return { services, bindEffectWithHeaders, userByEmail }
}

describe('peerReadSourceFromEnv', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('maps SERVICE_NAME=svc-agent to svc-agent', () => {
        vi.stubEnv('SERVICE_NAME', 'svc-agent')
        vi.stubEnv('OTEL_SERVICE_NAME', '')

        expect(peerReadSourceFromEnv()).toBe('svc-agent')
    })
})

describe('PeerReads', () => {
    it('signs the service claim for the peer and carries the active organization', async () => {
        const { services, bindEffectWithHeaders, userByEmail } = harness()
        const peer = new PeerReads(services, secretOf(SECRET), 'svc-project')

        const result = await runWithTenant(ORGANIZATION_ID, () =>
            Effect.runPromise(
                peer.call(
                    'identity',
                    identityInternalReadsContract,
                    (client) =>
                        client.userByEmail({ email: 'ada@example.test' })
                )
            )
        )

        expect(result).toEqual({ userId: 'user-1' })
        expect(bindEffectWithHeaders).toHaveBeenCalledWith(
            'identity',
            identityInternalReadsContract,
            expect.any(Function)
        )
        const headersOf = bindEffectWithHeaders.mock.calls[0]?.[2]
        const headers = headersOf?.() ?? {}
        expect(headers[ACTIVE_ORGANIZATION_HEADER]).toBe(ORGANIZATION_ID)
        expect(
            verifySystemActorClaim(
                headers[SYSTEM_ACTOR_HEADER] ?? '',
                SECRET,
                'identity'
            )
        ).toMatchObject({ source: 'svc-project', aud: 'identity' })
        expect(userByEmail).toHaveBeenCalledWith({
            email: 'ada@example.test',
        })
    })

    it('fails with StorageFailure when the platform secret is not configured', async () => {
        const { services, bindEffectWithHeaders, userByEmail } = harness()
        const peer = new PeerReads(services, secretOf(null), 'svc-project')

        const result = await Effect.runPromise(
            Effect.result(
                peer.call(
                    'identity',
                    identityInternalReadsContract,
                    (client) =>
                        client.userByEmail({ email: 'ada@example.test' })
                )
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        expect(result.failure).toBeInstanceOf(StorageFailure)
        expect(bindEffectWithHeaders).not.toHaveBeenCalled()
        expect(userByEmail).not.toHaveBeenCalled()
    })

    it('requires a wired peer client', async () => {
        const result = await Effect.runPromise(
            Effect.result(requirePeerReads(undefined))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        expect(result.failure).toBeInstanceOf(StorageFailure)
    })
})
