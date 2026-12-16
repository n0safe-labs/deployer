/* eslint-disable turbo/no-undeclared-env-vars -- test toggles policy env */
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { UnixRequest, WorkloadPrincipal } from '@deployer/effect-unix'

import { RuntimeTraceRegistryImpl } from '../../../observability/runtime-trace'

import { RuntimeContextBuilder } from './runtime-context-builder.service'

const host = { context: () => Promise.resolve(Context.empty()) } as never

const workload: WorkloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-1',
    scopes: ['runtime:invoke'],
    expiresAt: 1_900_000_000_000,
}

const request = (
    headers: UnixRequest['headers'],
    requestId = 'req-1'
): UnixRequest => ({
    method: 'GET',
    path: '/v1/meta',
    headers,
    requestId,
    workload,
    signal: new AbortController().signal,
})

describe('RuntimeContextBuilder', () => {
    it('preserves and canonicalizes a valid incoming traceparent and records it', async () => {
        const registry = new RuntimeTraceRegistryImpl()
        const builder = new RuntimeContextBuilder(host, registry)
        const raw = '00-4BF92F3577B34DA6A3CE929D0E0E4736-00F067AA0BA902B7-01'

        const context = await Effect.runPromise(
            builder.build(
                request({ traceparent: raw, 'x-custom': 'kept' }, 'req-trace')
            )
        )

        expect(context.traceparent).toBe(
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        )
        expect(registry.get('req-trace')).toBe(context.traceparent)
        expect(context.requestId).toBe('req-trace')
        expect(context.request.headers).toMatchObject({
            traceparent: raw,
            'x-custom': 'kept',
        })
        expect(context.workload).toEqual(workload)
        expect(context['effect/context']).toEqual(Context.empty())
    })

    it('mints a fresh sampled root traceparent for absent or invalid headers', async () => {
        const registry = new RuntimeTraceRegistryImpl()
        const builder = new RuntimeContextBuilder(host, registry)

        const absent = await Effect.runPromise(
            builder.build(request({}, 'req-absent'))
        )
        expect(absent.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
        expect(absent.traceparent).not.toMatch(/^00-0{32}-0{16}-01$/)

        const invalid = await Effect.runPromise(
            builder.build(
                request({ traceparent: 'not-a-traceparent' }, 'req-invalid')
            )
        )
        expect(invalid.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
        expect(registry.get('req-absent')).toBe(absent.traceparent)
        expect(registry.get('req-invalid')).toBe(invalid.traceparent)
        expect(invalid.traceparent).not.toBe(absent.traceparent)
    })

    it('best-effort syncs the quota policy with the verified principal when remote policy is enabled', async () => {
        const synced: Record<string, unknown>[] = []
        const policies = {
            syncIfNeeded: (call: Record<string, unknown>) => {
                synced.push(call)
                return Effect.succeed(null)
            },
        }
        const hostWithRun = {
            context: () => Promise.resolve(Context.empty()),
            run: (effect: Effect.Effect<unknown>) => Effect.runPromise(effect),
        } as never
        const builder = new RuntimeContextBuilder(
            hostWithRun,
            undefined,
            policies as never
        )
        const previous = process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE
        process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE = 'true'
        try {
            const context = await Effect.runPromise(
                builder.build(request({}, 'req-policy'))
            )
            expect(context.requestId).toBe('req-policy')
            expect(synced).toHaveLength(1)
            expect(synced[0]).toMatchObject({
                requestId: 'req-policy',
                workload,
                traceparent: context.traceparent,
            })
        } finally {
            if (previous === undefined) {
                Reflect.deleteProperty(
                    process.env,
                    'NODE_AGENT_RUNTIME_POLICY_REMOTE'
                )
            } else {
                process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE = previous
            }
        }
    })

    it('still builds the request context when the quota policy sync fails', async () => {
        const policies = {
            syncIfNeeded: () => Effect.fail(new Error('governance down')),
        }
        const hostWithRun = {
            context: () => Promise.resolve(Context.empty()),
            run: (effect: Effect.Effect<unknown>) => Effect.runPromise(effect),
        } as never
        const builder = new RuntimeContextBuilder(
            hostWithRun,
            undefined,
            policies as never
        )
        const previous = process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE
        process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE = 'true'
        try {
            const context = await Effect.runPromise(
                builder.build(request({}, 'req-policy-failure'))
            )
            expect(context.requestId).toBe('req-policy-failure')
        } finally {
            if (previous === undefined) {
                Reflect.deleteProperty(
                    process.env,
                    'NODE_AGENT_RUNTIME_POLICY_REMOTE'
                )
            } else {
                process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE = previous
            }
        }
    })

    it('still returns a traceparent without a registry', async () => {
        const builder = new RuntimeContextBuilder(host)

        const context = await Effect.runPromise(
            builder.build(
                request(
                    {
                        traceparent:
                            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                    },
                    'req-no-registry'
                )
            )
        )

        expect(context.traceparent).toBe(
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        )
        expect(context.requestId).toBe('req-no-registry')
    })
})
