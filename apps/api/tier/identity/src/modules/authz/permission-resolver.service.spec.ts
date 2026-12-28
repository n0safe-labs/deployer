import { Effect, Layer } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PermissionSnapshot } from '@deployer/auth/permissions'

import {
    PermissionResolverService,
    type PermissionSnapshotEffectReader,
} from './permission-resolver.service'

/**
 * `SEC-055`: the resolver answers from one snapshot, keeps deciding from a warm cache, and FAILS (never allows) when the
 * source cannot be read.
 */
const snapshot: PermissionSnapshot = {
    epoch: 4,
    roles: [
        { name: 'viewer', permissions: ['user:get'] },
        { name: 'admin', permissions: ['user:get', 'user:update'] },
    ],
    grants: [
        {
            id: 'g1',
            subjectId: 'u1',
            effect: 'allow',
            target: { kind: 'role', role: 'admin' },
            scope: { kind: 'platform' },
        },
        {
            id: 'g2',
            subjectId: 'u1',
            effect: 'deny',
            target: { kind: 'permission', permission: 'user:update' },
            scope: { kind: 'platform' },
        },
    ],
}

const request = {
    subjectId: 'u1',
    scope: { kind: 'platform' } as const,
    lineage: [{ kind: 'platform' } as const],
}

const run = <A, E>(
    reader: PermissionSnapshotEffectReader,
    use: (resolver: PermissionResolverService['Service']) => Effect.Effect<A, E>
): Promise<A> =>
    Effect.gen(function* () {
        return yield* use(yield* PermissionResolverService)
    }).pipe(
        Effect.provide(
            Layer.succeed(
                PermissionResolverService,
                new PermissionResolverService.live(reader)
            )
        ),
        Effect.runPromise
    )

describe('PermissionResolverService', () => {
    it('resolves capabilities through grants, roles and deny-first', async () => {
        const read = vi.fn(() => Effect.succeed(snapshot))
        const result = await run({ read }, (resolver) =>
            Effect.all({
                capabilities: resolver.capabilities(request),
                allowed: resolver.decide({
                    ...request,
                    permission: 'user:get',
                }),
                denied: resolver.decide({
                    ...request,
                    permission: 'user:update',
                }),
                epoch: resolver.epoch(),
            })
        )

        expect([...result.capabilities]).toEqual(['user:get'])
        expect(result.allowed).toMatchObject({ allowed: true })
        expect(result.denied).toMatchObject({
            allowed: false,
            code: 'explicit-deny',
        })
        expect(result.epoch).toBe(4)
        expect(read).toHaveBeenCalledTimes(1)
    })

    it('fails closed when the source throws', async () => {
        const reader: PermissionSnapshotEffectReader = {
            read: () =>
                Effect.sync(() => {
                    throw new Error('postgres down')
                }),
        }

        await expect(
            run(reader, (resolver) => resolver.capabilities(request))
        ).rejects.toMatchObject({
            _tag: 'GrantUnavailable',
            kind: 'dependency_missing',
        })
    })

    it('re-reads after invalidate', async () => {
        const read = vi.fn(() => Effect.succeed(snapshot))
        await run({ read }, (resolver) =>
            Effect.gen(function* () {
                yield* resolver.capabilities(request)
                yield* resolver.invalidate()
                yield* resolver.capabilities(request)
            })
        )
        expect(read).toHaveBeenCalledTimes(2)
    })
})
