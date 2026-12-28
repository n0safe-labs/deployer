import '@orpc/effect/extensions/effect'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import {
    SessionResolver,
    type SessionResolverShape,
} from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { DEFAULT_ORGANIZATION_ID } from '@deployer/shared/core/modules/tenant/tenant-context'

import { CapabilityRegistry } from '../registry/capability-registry.service'
import { CapabilityDiscoveryService } from '../services/capability-discovery.service'
import { CapabilityDispatcherService } from '../services/capability-dispatcher.service'

import { CapabilitiesController } from './capabilities.controller'

async function callProcedure<TOutput>(
    procedure: unknown,
    input: unknown,
    context: unknown
): Promise<TOutput> {
    return call(
        procedure as never,
        input as never,
        { context } as never
    ) as Promise<TOutput>
}

const session = {
    session: { id: 'session-1' },
    user: { id: 'user-1', role: 'owner' },
} as unknown as UserSession

const sessionInOrganization = (activeOrganizationId: string): UserSession =>
    ({
        session: { id: 'session-1', activeOrganizationId },
        user: { id: 'user-1', role: 'owner' },
    }) as unknown as UserSession

function harness(options?: {
    session?: UserSession
    headers?: Record<string, string>
}) {
    const invoke = vi.fn(() =>
        Effect.succeed({
            status: 'completed' as const,
            capabilityId: 'projects.list',
            result: { data: [], meta: {} },
            auditId: 'audit-1',
        })
    )
    const dispatcher = { invoke } as unknown as Context.Service.Shape<
        typeof CapabilityDispatcherService
    >
    const registry = new CapabilityRegistry.live()
    const discovery = new CapabilityDiscoveryService.live()
    const sessions: SessionResolverShape = {
        resolve: () => Effect.succeed(null),
    }
    const resolvedSession = options?.session ?? session
    const headers = options?.headers ?? { 'x-correlation-id': 'corr-1' }
    const context = (authenticated: boolean) => ({
        ...(authenticated
            ? {
                  auth: {
                      isLoggedIn: true,
                      session: resolvedSession.session,
                      user: resolvedSession.user,
                      requireAuth: () => resolvedSession,
                  },
              }
            : {}),
        ...effectContext(
            Context.empty().pipe(
                Context.add(SessionResolver, sessions),
                Context.add(CapabilityRegistry, registry),
                Context.add(CapabilityDiscoveryService, discovery),
                Context.add(CapabilityDispatcherService, dispatcher)
            )
        ),
        request: { headers },
    })
    return { controller: new CapabilitiesController(), invoke, context }
}

describe('CapabilitiesController', () => {
    it('refuses unauthenticated search, describe and invoke with 401', async () => {
        const h = harness()

        await expect(
            callProcedure(
                h.controller.search(),
                { query: 'deploy', limit: 20 },
                h.context(false)
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                h.controller.describe(),
                { capabilityId: 'projects.list' },
                h.context(false)
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                h.controller.invoke(),
                { capabilityId: 'projects.list', arguments: {} },
                h.context(false)
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(h.invoke).not.toHaveBeenCalled()
    })

    it('delegates an authenticated search and describe to discovery', async () => {
        const h = harness()

        const search = await callProcedure<{
            items: { id: string }[]
            total: number
        }>(
            h.controller.search(),
            { query: 'fleet', limit: 20 },
            h.context(true)
        )
        expect(search.items.map((item) => item.id)).toContain('fleet.nodes')

        const described = await callProcedure<{
            capability: { id: string; inputSchema: unknown }
        }>(
            h.controller.describe(),
            { capabilityId: 'projects.list' },
            h.context(true)
        )
        expect(described.capability.id).toBe('projects.list')
        expect(described.capability.inputSchema).toHaveProperty('properties')
    })

    it('delegates an authenticated invoke with the session, organization and correlation', async () => {
        const h = harness()
        const result = await callProcedure<{ status: string; auditId: string }>(
            h.controller.invoke(),
            { capabilityId: 'projects.list', arguments: {} },
            h.context(true)
        )

        expect(result).toMatchObject({
            status: 'completed',
            auditId: 'audit-1',
        })
        expect(h.invoke).toHaveBeenCalledWith({
            input: { capabilityId: 'projects.list', arguments: {} },
            session,
            organizationId: DEFAULT_ORGANIZATION_ID,
            correlationId: 'corr-1',
        })
    })

    it('uses the authenticated session organization when no header is sent', async () => {
        const session = sessionInOrganization('org-session')
        const h = harness({ session })

        await callProcedure(
            h.controller.invoke(),
            { capabilityId: 'projects.list', arguments: {} },
            h.context(true)
        )

        expect(h.invoke).toHaveBeenCalledWith({
            input: { capabilityId: 'projects.list', arguments: {} },
            session,
            organizationId: 'org-session',
            correlationId: 'corr-1',
        })
    })

    it('accepts an explicit header matching the authenticated session organization', async () => {
        const session = sessionInOrganization('org-session')
        const h = harness({
            session,
            headers: {
                'x-correlation-id': 'corr-1',
                'x-organization-id': 'org-session',
            },
        })

        const result = await callProcedure<{ status: string }>(
            h.controller.invoke(),
            { capabilityId: 'projects.list', arguments: {} },
            h.context(true)
        )

        expect(result.status).toBe('completed')
        expect(h.invoke).toHaveBeenCalledWith({
            input: { capabilityId: 'projects.list', arguments: {} },
            session,
            organizationId: 'org-session',
            correlationId: 'corr-1',
        })
    })

    it('refuses an explicit header conflicting with the authenticated session organization before dispatch', async () => {
        const session = sessionInOrganization('org-session')
        const h = harness({
            session,
            headers: {
                'x-correlation-id': 'corr-1',
                'x-organization-id': 'org-other',
            },
        })

        await expect(
            callProcedure(
                h.controller.invoke(),
                { capabilityId: 'projects.list', arguments: {} },
                h.context(true)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(h.invoke).not.toHaveBeenCalled()
    })
})
