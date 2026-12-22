import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    GATEWAY_NODE_ASSERTION_HEADER,
    GATEWAY_NODE_ASSERTION_KIND,
    GATEWAY_NODE_ASSERTION_KEY_PURPOSE,
    signGatewayNodeAssertion,
    type RuntimeGatewayAppInstanceVerify,
} from '@deployer/runtime-app-contracts/modules/gateway/index'
import type { AppInstanceEntity } from '@deployer/schema/global/platform/app-instance'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    AppInstanceService,
    type AppInstanceServiceShape,
    type AppInstanceVerificationResult,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { RuntimeAppGatewayController } from './runtime-app.gateway.controller'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const INSTANCE_ID = '11111111-1111-4111-8111-111111111111'
const EXPIRES_AT = new Date(Date.now() + 60_000)
const TOKEN = 'app-instance-token'

const instance: AppInstanceEntity = {
    id: INSTANCE_ID,
    label: 'managed-web',
    kind: 'managed',
    status: 'active',
    createdByUserId: null,
    lastSeenAt: new Date(),
    expiresAt: EXPIRES_AT,
    revokedAt: null,
    tokenGeneration: 3,
    claims: { kind: 'app_instance', scopes: ['app-instance:heartbeat'] },
    createdAt: new Date(),
    updatedAt: new Date(),
}

const OK_RESULT: AppInstanceVerificationResult = {
    ok: true,
    instance,
    claims: instance.claims,
}

function assertion(overrides: { nowSeconds?: number } = {}): string {
    return signGatewayNodeAssertion(
        SECRET,
        {
            nodeId: 'node_a',
            requestId: 'node_req_1',
            jti: 'jti_1',
        },
        overrides.nowSeconds ?? NOW_SECONDS
    )
}

function signClaims(claims: Record<string, unknown>): string {
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
        'base64url'
    )
    const key = createHmac('sha256', SECRET)
        .update(GATEWAY_NODE_ASSERTION_KEY_PURPOSE)
        .digest()
    const signature = createHmac('sha256', key)
        .update(payload)
        .digest('base64url')
    return `${payload}.${signature}`
}

function contextWith(options: {
    readonly assertion?: string | null
    readonly secrets?: readonly string[]
    readonly verifyToken?: (
        token: string
    ) => Effect.Effect<AppInstanceVerificationResult, StorageFailure>
    readonly requestId?: string
}) {
    const headers = new Headers()
    if (options.assertion !== null && options.assertion !== undefined) {
        headers.set(GATEWAY_NODE_ASSERTION_HEADER, options.assertion)
    }
    const secrets = options.secrets ?? [SECRET]
    const verifyToken = vi.fn(
        options.verifyToken ?? (() => Effect.succeed(OK_RESULT))
    )
    const services = Context.empty().pipe(
        Context.add(PlatformSecret, {
            get: () => Effect.succeed(secrets[0] ?? null),
            accepted: () => Effect.succeed([...secrets]),
        }),
        Context.add(AppInstanceService, {
            verifyToken,
        } as unknown as AppInstanceServiceShape)
    )
    return {
        verifyToken,
        context: {
            request: new Request(
                'http://runtime.test/app/v1/runtime/gateway/app-instance/verify',
                { method: 'POST', headers }
            ),
            ...(options.requestId === undefined
                ? {}
                : { requestId: options.requestId }),
            ...effectContext(services),
        },
    }
}

const controller = new RuntimeAppGatewayController()

describe('RuntimeAppGatewayController app-instance verify', () => {
    it('verifies a signed node assertion and returns the verified app-instance identity', async () => {
        const { context, verifyToken } = contextWith({
            assertion: assertion(),
            requestId: 'req_gateway_1',
        })
        const result = await callProcedure<RuntimeGatewayAppInstanceVerify>(
            controller.verify(),
            { token: TOKEN },
            context
        )
        expect(result).toEqual({
            ok: true,
            appInstanceId: INSTANCE_ID,
            label: 'managed-web',
            kind: 'managed',
            scopes: ['app-instance:heartbeat'],
            tokenGeneration: 3,
            expiresAt: EXPIRES_AT.toISOString(),
        })
        expect(verifyToken).toHaveBeenCalledTimes(1)
        expect(verifyToken).toHaveBeenCalledWith(TOKEN)
    })

    it('returns a typed refusal result when the app-instance token is rejected', async () => {
        const { context } = contextWith({
            assertion: assertion(),
            verifyToken: () => Effect.succeed({ ok: false, reason: 'revoked' }),
        })
        const result = await callProcedure<RuntimeGatewayAppInstanceVerify>(
            controller.verify(),
            { token: TOKEN },
            context
        )
        expect(result).toEqual({ ok: false, reason: 'revoked' })
    })

    it('fails 503 platform_secret_unavailable when no usable platform secret exists', async () => {
        const assertionValue = assertion()
        const { context } = contextWith({
            assertion: assertionValue,
            secrets: [],
        })
        const error = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            context
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'platform_secret_unavailable',
                details: { reason: 'platform_secret_unavailable' },
            },
        })
        expect(JSON.stringify(error)).not.toContain(SECRET)
        expect(JSON.stringify(error)).not.toContain(assertionValue)
        expect(
            (error as { data?: Record<string, unknown> }).data
        ).not.toHaveProperty('requestId')
    })

    it('fails 401 gateway_node_assertion_missing when the assertion header is absent', async () => {
        const { context } = contextWith({
            assertion: null,
            requestId: 'req_gateway_1',
        })
        const error = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            context
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                code: 'UNAUTHENTICATED',
                reason: 'gateway_node_assertion_missing',
                requestId: 'req_gateway_1',
                details: { reason: 'gateway_node_assertion_missing' },
            },
        })
    })

    it('fails 401 with typed reasons for malformed, forged, expired and wrong-audience assertions', async () => {
        const malformed = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            contextWith({ assertion: 'not-a-node-assertion' }).context
        ).catch((cause: unknown) => cause)
        expect(malformed).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'gateway_node_assertion_malformed',
                details: { reason: 'gateway_node_assertion_malformed' },
            },
        })

        const forgedAssertion = signGatewayNodeAssertion(
            'other-secret',
            { nodeId: 'node_a', requestId: 'node_req_1', jti: 'jti_1' },
            NOW_SECONDS
        )
        const forged = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            contextWith({ assertion: forgedAssertion }).context
        ).catch((cause: unknown) => cause)
        expect(forged).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'gateway_node_assertion_signature_invalid',
                details: {
                    reason: 'gateway_node_assertion_signature_invalid',
                },
            },
        })
        expect(JSON.stringify(forged)).not.toContain(forgedAssertion)
        expect(JSON.stringify(forged)).not.toContain(SECRET)

        const expiredAssertion = assertion({ nowSeconds: NOW_SECONDS - 120 })
        const expired = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            contextWith({ assertion: expiredAssertion }).context
        ).catch((cause: unknown) => cause)
        expect(expired).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'gateway_node_assertion_expired',
                details: { reason: 'gateway_node_assertion_expired' },
            },
        })

        const wrongAudienceAssertion = signClaims({
            v: 1,
            kind: GATEWAY_NODE_ASSERTION_KIND,
            aud: 'other-service',
            nodeId: 'node_a',
            requestId: 'node_req_1',
            jti: 'jti_1',
            iat: NOW_SECONDS,
            exp: NOW_SECONDS + 60,
        })
        const wrongAudience = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            contextWith({ assertion: wrongAudienceAssertion }).context
        ).catch((cause: unknown) => cause)
        expect(wrongAudience).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'gateway_node_assertion_wrong_audience',
                details: { reason: 'gateway_node_assertion_wrong_audience' },
            },
        })
    })

    it('maps app-instance store failures to 503 app_instance_store_unavailable', async () => {
        const { context } = contextWith({
            assertion: assertion(),
            verifyToken: () =>
                Effect.fail(
                    new StorageFailure({ cause: new Error('database down') })
                ),
        })
        const error = await callProcedure(
            controller.verify(),
            { token: TOKEN },
            context
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'app_instance_store_unavailable',
                details: { reason: 'app_instance_store_unavailable' },
            },
        })
        expect(JSON.stringify(error)).not.toContain('database down')
    })
})
