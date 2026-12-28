import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ForbiddenError } from '@n0safe-labs/errors'

import { actionHash } from '@deployer/auth/server'
import { approvalContract } from '@deployer/identity-contracts'

import { verifySystemActorClaim } from '../auth/system-actor/system-actor'

import { ApprovalGuard } from './approval.guard'

import type { ServiceClientRegistry } from '../../../server/service-client/service-client'

/** A client that records the call and answers with whatever the case needs (success or failure). */
function client(answer: () => unknown) {
    const require = vi.fn(() =>
        Effect.suspend(() => {
            try {
                return Effect.succeed(answer())
            } catch (cause) {
                return Effect.fail(cause)
            }
        })
    )
    const systemActorEffectFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({ require })
    )
    return {
        services: {
            systemActorEffectFor,
        } as unknown as Pick<ServiceClientRegistry, 'systemActorEffectFor'>,
        require,
        systemActorEffectFor,
    }
}

const SECRET = 'platform-secret-gen-1'
const secrets = (value: string | null = SECRET) => ({
    get: () => Effect.succeed(value),
    accepted: () => Effect.succeed(value === null ? [] : [value]),
})
const guardOf = (
    services: Pick<ServiceClientRegistry, 'systemActorEffectFor'>,
    value?: string | null
) => new ApprovalGuard.live(services, secrets(value))

describe('ApprovalGuard', () => {
    it('asks identity about the same digest the requester files', async () => {
        const { services, require, systemActorEffectFor } = client(() => ({
            allowed: true,
        }))

        await Effect.runPromise(
            guardOf(services).require(
                'user-1',
                'project:delete',
                'project.delete',
                ['p-1']
            )
        )

        // The question is asked as the system: a claim for identity, signed with the platform secret, naming the requester.
        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            approvalContract,
            expect.any(String)
        )
        const token = systemActorEffectFor.mock.calls[0]?.[2]
        expect(token).toBeDefined()
        expect(
            verifySystemActorClaim(token ?? '', SECRET, 'identity')
        ).toMatchObject({ subject: 'user-1', source: 'approval-guard' })
        expect(
            verifySystemActorClaim(token ?? '', SECRET, 'runtime')
        ).toBeNull()
        expect(
            verifySystemActorClaim(token ?? '', 'another', 'identity')
        ).toBeNull()
        expect(require).toHaveBeenCalledWith({
            requesterId: 'user-1',
            permission: 'project:delete',
            actionHash: actionHash('project.delete', 'p-1'),
        })
    })

    it("turns a refusal into ForbiddenError, keeping the API's message", async () => {
        const { services } = client(() => {
            throw new Error(
                'approval required: ask another admin to approve action abc'
            )
        })

        const result = await Effect.runPromise(
            Effect.result(
                guardOf(services).require(
                    'user-1',
                    'deployment:create',
                    'deployment.create',
                    ['s-1']
                )
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        expect(result.failure).toBeInstanceOf(ForbiddenError)
        expect(result.failure.message).toContain('approval required')
    })

    it('fails closed when identity is unreachable', async () => {
        const { services } = client(() => {
            throw new TypeError('fetch failed')
        })

        const result = await Effect.runPromise(
            Effect.result(
                guardOf(services).require(
                    'user-1',
                    'container:exec',
                    'container.exec',
                    ['c-1']
                )
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        expect(result.failure).toBeInstanceOf(ForbiddenError)
        expect(result.failure.message).toBe('fetch failed')
    })

    it('fails closed, without calling identity, when there is no platform secret to sign with', async () => {
        const { services, require, systemActorEffectFor } = client(() => ({
            allowed: true,
        }))

        const result = await Effect.runPromise(
            Effect.result(
                guardOf(services, null).require(
                    'user-1',
                    'project:delete',
                    'project.delete',
                    ['p-1']
                )
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        expect(result.failure).toBeInstanceOf(ForbiddenError)
        expect(result.failure.message).toContain(
            'platform secret is not configured'
        )
        expect(systemActorEffectFor).not.toHaveBeenCalled()
        expect(require).not.toHaveBeenCalled()
    })
})
