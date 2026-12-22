import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import type { ServiceClientShape } from '@deployer/shared/server'

import {
    processCreateResourceHash,
    processExecResourceHash,
    RuntimeAppProcessApprovalPort,
    type RuntimeAppProcessApprovalInput,
} from './runtime-app.process-approval.port'
import { testClaims } from './runtime-app.g04.test-helpers'

const claims = testClaims({ sub: 'wl_requester' })
const SECRET = 'platform-secret-gen-1'

const secrets = (value: string | null = SECRET) => ({
    get: () => Effect.succeed(value),
    accepted: () => Effect.succeed(value === null ? [] : [value]),
})

const input: RuntimeAppProcessApprovalInput = {
    requesterId: claims.sub,
    actionType: 'processes.create',
    actionId: 'worker',
    resourceHash: 'a'.repeat(64),
    permission: 'container:write',
}

function services(answer: () => unknown) {
    const requireAction = vi.fn(() => Promise.resolve().then(answer))
    const systemActorClientFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({
            requireAction,
        })
    )
    return {
        shape: { systemActorClientFor } as unknown as ServiceClientShape,
        systemActorClientFor,
        requireAction,
    }
}

describe('process action-bound approval port', () => {
    it('asks identity as the system, bound to the workload requester, with the exact action binding', async () => {
        const client = services(() => ({ allowed: true }))
        const port = new RuntimeAppProcessApprovalPort.live(
            client.shape,
            secrets()
        )
        const result = await Effect.runPromise(port.requireAction(input))
        expect(result).toEqual({ allowed: true })
        expect(client.systemActorClientFor).toHaveBeenCalledWith(
            'identity',
            expect.anything(),
            expect.any(String)
        )
        const token = client.systemActorClientFor.mock.calls[0]?.[2] ?? ''
        expect(verifySystemActorClaim(token, SECRET, 'identity')).toMatchObject(
            {
                source: 'runtime-app-process',
                subject: 'wl_requester',
            }
        )
        expect(client.requireAction).toHaveBeenCalledWith({
            requesterId: 'wl_requester',
            actionType: 'processes.create',
            actionId: 'worker',
            resourceHash: 'a'.repeat(64),
            permission: 'container:write',
        })
    })

    it('maps identity refusal codes to typed authentication failures', async () => {
        const cases = [
            [
                'approval_required: ask another admin to approve action abc',
                'approval_required',
                'FORBIDDEN',
            ],
            [
                'approval_policy_missing: no approval policy is declared',
                'approval_policy_missing',
                'BAD_REQUEST',
            ],
            [
                'approval_expired: the approval request has expired',
                'approval_expired',
                'BAD_REQUEST',
            ],
            [
                'approval_already_consumed: the approval for this action was already consumed',
                'approval_already_consumed',
                'CONFLICT',
            ],
            ['forbidden', 'approval_denied', 'FORBIDDEN'],
        ] as const
        for (const [message, reason, code] of cases) {
            const client = services(() => {
                throw Object.assign(new Error(message), {
                    code,
                    data: { message },
                })
            })
            const port = new RuntimeAppProcessApprovalPort.live(
                client.shape,
                secrets()
            )
            const result = await Effect.runPromise(port.requireAction(input))
            expect(result.allowed, message).toBe(false)
            if (!result.allowed) {
                expect(result.reason, message).toBe(reason)
                expect(result.message, message).toContain(message)
            }
        }
    })

    it('fails closed on missing platform secret, unreachable identity and signing errors', async () => {
        const missingSecret = services(() => ({ allowed: true }))
        const noSecretResult = await Effect.runPromise(
            new RuntimeAppProcessApprovalPort.live(
                missingSecret.shape,
                secrets(null)
            ).requireAction(input)
        )
        expect(noSecretResult).toMatchObject({
            allowed: false,
            reason: 'approval_denied',
            cause: 'platform_secret_unavailable',
        })
        expect(missingSecret.systemActorClientFor).not.toHaveBeenCalled()

        const unreachable = services(() => {
            throw new TypeError('fetch failed')
        })
        const unreachableResult = await Effect.runPromise(
            new RuntimeAppProcessApprovalPort.live(
                unreachable.shape,
                secrets()
            ).requireAction(input)
        )
        expect(unreachableResult).toMatchObject({
            allowed: false,
            reason: 'approval_denied',
        })
        if (!unreachableResult.allowed) {
            expect(unreachableResult.cause).toContain('fetch failed')
        }
    })

    it('binds resource hashes to exact scope, image/command and execution bounds', () => {
        const baseCreate = processCreateResourceHash({
            claims,
            name: 'worker',
            image: 'registry.example/app@sha256:aaa',
            command: ['node', 'worker.js'],
            ttlSeconds: 3600,
        })
        expect(baseCreate).toMatch(/^[0-9a-f]{64}$/)
        expect(baseCreate).toBe(
            processCreateResourceHash({
                claims: { ...claims },
                name: 'worker',
                image: 'registry.example/app@sha256:aaa',
                command: ['node', 'worker.js'],
                ttlSeconds: 3600,
            })
        )
        expect(
            processCreateResourceHash({
                claims,
                name: 'worker',
                image: 'registry.example/app@sha256:bbb',
                command: ['node', 'worker.js'],
                ttlSeconds: 3600,
            })
        ).not.toBe(baseCreate)
        expect(
            processCreateResourceHash({
                claims,
                name: 'worker',
                image: 'registry.example/app@sha256:aaa',
                command: ['node', 'other.js'],
                ttlSeconds: 3600,
            })
        ).not.toBe(baseCreate)
        expect(
            processCreateResourceHash({
                claims: testClaims({ sub: 'wl_other' }),
                name: 'worker',
                image: 'registry.example/app@sha256:aaa',
                command: ['node', 'worker.js'],
                ttlSeconds: 3600,
            })
        ).not.toBe(baseCreate)

        const baseExec = processExecResourceHash({
            claims,
            processId: 'proc-1',
            command: ['id'],
            timeoutMs: 1000,
            maxOutputBytes: 1024,
        })
        expect(baseExec).toMatch(/^[0-9a-f]{64}$/)
        expect(
            processExecResourceHash({
                claims,
                processId: 'proc-1',
                command: ['whoami'],
                timeoutMs: 1000,
                maxOutputBytes: 1024,
            })
        ).not.toBe(baseExec)
        expect(
            processExecResourceHash({
                claims,
                processId: 'proc-2',
                command: ['id'],
                timeoutMs: 1000,
                maxOutputBytes: 1024,
            })
        ).not.toBe(baseExec)
    })
})
