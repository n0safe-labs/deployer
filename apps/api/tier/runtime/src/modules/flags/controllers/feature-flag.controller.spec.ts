import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { FeatureFlagService } from '../services/feature-flag.service'

import { FeatureFlagController } from './feature-flag.controller'

const FLAG_ID = '11111111-1111-4111-8111-111111111111'

const flag = {
    id: FLAG_ID,
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: '',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

function harness() {
    const service = {
        list: vi.fn(() =>
            Effect.succeed({
                items: [flag],
                generatedAt: '2026-12-01T00:00:00.000Z',
            })
        ),
        get: vi.fn(() => Effect.succeed(flag)),
        create: vi.fn(() => Effect.succeed(flag)),
        update: vi.fn(() => Effect.succeed(flag)),
        remove: vi.fn(() => Effect.succeed({ deleted: true })),
        evaluate: vi.fn(() =>
            Effect.succeed({
                key: 'checkout.v2',
                value: true,
                kind: 'boolean',
                source: 'fallback',
                reason: 'unknown',
                flagId: null,
                scopeKind: null,
            })
        ),
        events: vi.fn(() =>
            Effect.succeed({
                events: [],
                generatedAt: '2026-12-01T00:00:00.000Z',
            })
        ),
    }
    const context = (role: string | null = 'admin') => ({
        ...(role === null
            ? {}
            : {
                  auth: {
                      isLoggedIn: true,
                      session: { id: 'session-1' },
                      user: { id: 'user-1', role },
                      requireAuth: () => ({
                          user: { id: 'user-1', role },
                          session: { id: 'session-1' },
                      }),
                  },
              }),
        request: { headers: {} },
        ...effectContext(
            Context.empty().pipe(
                Context.add(FeatureFlagService, service as never)
            )
        ),
    })
    return { controller: new FeatureFlagController(), service, context }
}

describe('FeatureFlagController', () => {
    const audit = auditController(new FeatureFlagController(), 'featureFlags')

    it('declares exactly one delegated access reason on every procedure', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect([...audit.declared].sort()).toEqual([
            'featureFlags.create',
            'featureFlags.delete',
            'featureFlags.evaluate',
            'featureFlags.events',
            'featureFlags.get',
            'featureFlags.list',
            'featureFlags.update',
        ])
        expect(audit.delegated).toHaveLength(7)
        for (const entry of audit.delegated) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })

    it('refuses a non-admin role before running the service', async () => {
        const h = harness()

        await expect(
            callProcedure(
                h.controller.list(),
                { query: {} },
                h.context('viewer')
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.service.list).not.toHaveBeenCalled()
    })

    it('uses the authenticated actor id and forwards each input', async () => {
        const h = harness()

        await callProcedure(
            h.controller.list(),
            { query: { scopeKind: 'platform' } },
            h.context()
        )
        expect(h.service.list).toHaveBeenCalledWith({ scopeKind: 'platform' })

        const body = {
            key: 'checkout.v2',
            name: 'Checkout',
            description: '',
            kind: 'boolean',
            value: true,
            enabled: true,
            scopeKind: 'platform',
            projectId: null,
            environmentId: null,
            serviceId: null,
            priority: 0,
            rolloutPercentage: 100,
        }
        await callProcedure(h.controller.create(), body, h.context())
        expect(h.service.create).toHaveBeenCalledWith('user-1', body)

        await callProcedure(
            h.controller.update(),
            { params: { id: FLAG_ID }, body: { value: false, rowVersion: 1 } },
            h.context()
        )
        expect(h.service.update).toHaveBeenCalledWith('user-1', FLAG_ID, {
            value: false,
            rowVersion: 1,
        })

        await callProcedure(
            h.controller.delete(),
            { params: { id: FLAG_ID }, query: { rowVersion: 2, note: 'gone' } },
            h.context()
        )
        expect(h.service.remove).toHaveBeenCalledWith('user-1', FLAG_ID, {
            rowVersion: 2,
            note: 'gone',
        })

        const evaluation = {
            key: 'checkout.v2',
            context: {},
            fallback: false,
        }
        await callProcedure(h.controller.evaluate(), evaluation, h.context())
        expect(h.service.evaluate).toHaveBeenCalledWith(
            'checkout.v2',
            {},
            false
        )

        await callProcedure(
            h.controller.events(),
            { params: { id: FLAG_ID } },
            h.context()
        )
        expect(h.service.events).toHaveBeenCalledWith(FLAG_ID)
    })
})
