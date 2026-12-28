import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { runWithServiceAuth } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { agentServiceClientOptions } from './service-client-options'
import { serviceOrigin } from './service-origin'

const passthroughSchema = {
    '~standard': {
        version: 1 as const,
        vendor: 'agent-service-registry-test',
        validate: (value: unknown) => ({ value }),
    },
}

const testContract = oc
    .meta(openapi({ tags: ['Agent test'], prefix: '/test' }))
    .router({
        ping: oc.output(passthroughSchema),
    })

type PingClient = {
    ping: (input: unknown) => Effect.Effect<unknown, unknown>
}

type SentRequest = {
    readonly url: string
    readonly headers: Record<string, string>
}

function recordFetch(sent: SentRequest[]): () => void {
    const original = globalThis.fetch
    globalThis.fetch = ((
        input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1]
    ) => {
        const url =
            typeof input === 'string'
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url
        const headers: Record<string, string> = {}
        new Headers(init?.headers).forEach((value, key) => {
            headers[key] = value
        })
        sent.push({ url, headers })
        return Promise.resolve(
            new Response('{}', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            })
        )
    }) as typeof fetch
    return () => {
        globalThis.fetch = original
    }
}

describe('serviceOrigin', () => {
    const originalPrefix = process.env.DEPLOYER_PREFIX

    afterEach(() => {
        if (originalPrefix === undefined) delete process.env.DEPLOYER_PREFIX
        else process.env.DEPLOYER_PREFIX = originalPrefix
    })

    it('uses the unprefixed service name when DEPLOYER_PREFIX is unset or blank', () => {
        delete process.env.DEPLOYER_PREFIX
        expect(serviceOrigin('identity')).toBe('http://svc-identity:3102')

        process.env.DEPLOYER_PREFIX = '   '
        expect(serviceOrigin('health')).toBe('http://svc-health:3101')
    })

    it('uses the trimmed prefixed service name when DEPLOYER_PREFIX is set', () => {
        process.env.DEPLOYER_PREFIX = '  acme  '
        expect(serviceOrigin('runtime')).toBe('http://svc-runtime-acme:3105')
    })
})

describe('ServiceClientRegistry (agent options)', () => {
    const originalPrefix = process.env.DEPLOYER_PREFIX
    let stopFetch: (() => void) | undefined

    beforeEach(() => {
        delete process.env.DEPLOYER_PREFIX
    })

    afterEach(() => {
        stopFetch?.()
        stopFetch = undefined
        if (originalPrefix === undefined) delete process.env.DEPLOYER_PREFIX
        else process.env.DEPLOYER_PREFIX = originalPrefix
    })

    it('returns a lazy, cached Effect client for the named service', async () => {
        const sent: SentRequest[] = []
        stopFetch = recordFetch(sent)
        const registry = new ServiceClientRegistry(agentServiceClientOptions)

        const first = registry.bindEffect(
            'health',
            testContract
        ) as unknown as PingClient
        const second = registry.bindEffect(
            'health',
            testContract
        ) as unknown as PingClient

        expect(second).toBe(first)
        expect(sent).toEqual([])

        const effect = first.ping({})
        expect(sent).toEqual([])

        await Effect.runPromise(effect)
        expect(sent).toHaveLength(1)
        expect(sent[0]?.url).toContain('http://svc-health:3101/test/ping')
    })

    it('reads the caller credentials and audience-bound claim per call on one cached client', async () => {
        const sent: SentRequest[] = []
        stopFetch = recordFetch(sent)
        const registry = new ServiceClientRegistry(agentServiceClientOptions)
        const client = registry.bindEffect(
            'project',
            testContract
        ) as unknown as PingClient

        await runWithServiceAuth(
            {
                claimFor: (audience) => `claim-for-${audience}`,
                cookie: 'session=first',
                apiKey: 'dk_first',
            },
            () => Effect.runPromise(client.ping({}))
        )
        await runWithServiceAuth(
            {
                claimFor: (audience) => `claim-for-${audience}-second`,
                cookie: 'session=second',
            },
            () => Effect.runPromise(client.ping({}))
        )

        expect(sent).toHaveLength(2)
        expect(sent[0]?.headers.cookie).toBe('session=first')
        expect(sent[0]?.headers[CLAIM_HEADER]).toBe('claim-for-project')
        expect(sent[0]?.headers['x-api-key']).toBe('dk_first')
        expect(sent[1]?.headers.cookie).toBe('session=second')
        expect(sent[1]?.headers[CLAIM_HEADER]).toBe('claim-for-project-second')
        expect(sent[1]?.url).toContain('http://svc-project:3103/test/ping')
    })

    it('sends no claim when the caller has none and keeps the derived origin', async () => {
        const sent: SentRequest[] = []
        stopFetch = recordFetch(sent)
        process.env.DEPLOYER_PREFIX = 'tenant'
        const registry = new ServiceClientRegistry(agentServiceClientOptions)
        const client = registry.bindEffect(
            'fleet',
            testContract
        ) as unknown as PingClient

        await runWithServiceAuth({}, () => Effect.runPromise(client.ping({})))

        expect(sent).toHaveLength(1)
        expect(sent[0]?.url).toContain('http://svc-fleet-tenant:3104/test/ping')
        expect(sent[0]?.headers[CLAIM_HEADER]).toBeUndefined()
    })
})
