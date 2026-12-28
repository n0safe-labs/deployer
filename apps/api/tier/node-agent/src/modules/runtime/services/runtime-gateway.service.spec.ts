import { describe, expect, it } from 'vitest'

import { ORPCError } from '@orpc/client'
import { ServiceTimeout, ServiceUnreachable } from '@deployer/service-client'

import {
    RUNTIME_GATEWAY_SERVICES,
    RuntimeGatewayError,
    toRuntimeGatewayError,
} from './runtime-gateway.service'

describe('toRuntimeGatewayError', () => {
    it.each([
        ['UNAUTHORIZED', 'unauthorized'],
        ['FORBIDDEN', 'forbidden'],
        ['NOT_FOUND', 'not_found'],
        ['BAD_REQUEST', 'bad_request'],
        ['CONFLICT', 'conflict'],
    ] as const)('preserves ORPC %s as %s', (code, kind) => {
        const error = toRuntimeGatewayError(
            new ORPCError(code, { message: 'owner detail' })
        )

        expect(error).toBeInstanceOf(RuntimeGatewayError)
        expect(error.kind).toBe(kind)
    })

    it('maps ORPC codes without leaking their message', () => {
        const error = toRuntimeGatewayError(
            new ORPCError('FORBIDDEN', {
                message: 'Bearer secret-token-value',
            })
        )

        expect(error.kind).toBe('forbidden')
        expect(error.message).not.toContain('secret-token-value')
    })

    it('maps timeouts, transport failures and unknown errors to unavailable', () => {
        const timeout = toRuntimeGatewayError(
            new ServiceTimeout({
                service: 'runtime',
                origin: 'http://deployer.invalid',
                timeoutMs: 10_000,
            })
        )
        const unreachable = toRuntimeGatewayError(
            new ServiceUnreachable({
                service: 'project',
                origin: 'http://deployer.invalid',
                reason: 'ECONNREFUSED',
            })
        )
        const unknown = toRuntimeGatewayError(
            new Error('request failed with Bearer secret-token-value')
        )

        expect(timeout.kind).toBe('unavailable')
        expect(unreachable.kind).toBe('unavailable')
        expect(unknown.kind).toBe('unavailable')
        expect(unknown.message).not.toContain('secret-token-value')
        expect(unreachable.message).not.toContain('ECONNREFUSED')
    })

    it('keeps an existing gateway error and only knows project/runtime services', () => {
        const existing = new RuntimeGatewayError('conflict')

        expect(toRuntimeGatewayError(existing)).toBe(existing)
        expect(Object.values(RUNTIME_GATEWAY_SERVICES).sort()).toEqual([
            'project',
            'runtime',
        ])
    })
})
