import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { DomainConflictService } from '@deployer/shared/core/modules/domain/services/domain-conflict/domain-conflict.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { DomainRouteSync } from '@deployer/shared/core/modules/traefik/ports/domain-route-sync.port'

import { DomainServiceServiceImpl } from './domain-service.service'

const now = new Date('2026-11-16T10:00:00.000Z')
const domain = (verified: boolean, allowedSubdomains: string[] = []) => ({
    id: 'd1',
    projectId: 'p1',
    domain: 'a.example.com',
    verificationStatus: verified ? ('verified' as const) : ('pending' as const),
    verificationMethod: 'txt_record' as const,
    verificationToken: 'token',
    dnsRecordChecked: verified,
    lastVerificationAttempt: null,
    verifiedAt: verified ? now : null,
    allowedSubdomains,
    isPrimary: false,
    createdAt: now,
    updatedAt: now,
    metadata: {},
})

const input = {
    serviceId: 's1',
    projectDomainId: 'd1',
    subdomain: 'api',
    basePath: null,
    isPrimary: false,
    sslEnabled: true,
    sslProvider: 'letsencrypt' as const,
}

function run(
    options: {
        verified?: boolean
        belongs?: boolean
        allowedSubdomains?: string[]
        isPrimary?: boolean
        primaryMappingIds?: string[]
    } = {}
) {
    const mappings = {
        serviceBelongsToProject: vi.fn(() =>
            Effect.succeed(options.belongs ?? true)
        ),
        findByServiceId: vi.fn(() =>
            Effect.succeed(
                (options.primaryMappingIds ?? []).map((id) => ({
                    id,
                    serviceId: 's1',
                    isPrimary: true,
                }))
            )
        ),
        update: vi.fn(() => Effect.succeed({})),
        create: vi.fn((data: Record<string, unknown>) =>
            Effect.succeed({ id: 'm-new', ...data })
        ),
        getFullUrl: vi.fn(() => Effect.succeed('https://api.a.example.com')),
        findBySubdomain: vi.fn(() => Effect.succeed([])),
    }
    const domains = {
        findById: vi.fn(() =>
            Effect.succeed(
                domain(
                    options.verified ?? true,
                    options.allowedSubdomains ?? []
                )
            )
        ),
    }
    const conflicts = {
        checkSubdomainAvailability: vi.fn(() =>
            Effect.succeed({
                available: true,
                conflicts: [],
                suggestions: { availableBasePaths: [], message: 'free' },
            })
        ),
    }
    const access = { assertProjectAccess: vi.fn(() => Effect.void) }
    const routes = {
        syncServiceRoutes: vi.fn(() => Effect.succeed({ success: true })),
    }

    return {
        mappings,
        routes,
        effect: Effect.provide(
            new DomainServiceServiceImpl().addServiceDomain(
                {
                    ...input,
                    isPrimary: options.isPrimary ?? false,
                },
                'u1'
            ),
            Context.make(
                ServiceDomainMappingRepository,
                mappings as never
            ).pipe(
                Context.add(ProjectDomainRepository, domains as never),
                Context.add(DomainConflictService, conflicts as never),
                Context.add(ProjectAccessService, access as never),
                Context.add(DomainRouteSync, routes as never),
                Context.add(DatabasePort, {} as never),
                Context.add(ProjectAccessRepository, {} as never)
            )
        ),
    }
}

describe('DomainServiceService.addServiceDomain', () => {
    it('refuses an unverified project domain', async () => {
        const t = run({ verified: false })
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(
            /not verified/
        )
        expect(t.mappings.create).not.toHaveBeenCalled()
    })

    it("refuses a service that does not belong to the domain's project", async () => {
        const t = run({ belongs: false })
        await expect(Effect.runPromise(t.effect)).rejects.toBeDefined()
        expect(t.mappings.create).not.toHaveBeenCalled()
    })

    it("refuses a subdomain outside the domain's allow-list", async () => {
        const t = run({ allowedSubdomains: ['www'] })
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(/not allowed/)
        expect(t.mappings.create).not.toHaveBeenCalled()
    })

    it("clears the service's previous primary before adding a primary mapping", async () => {
        const t = run({ isPrimary: true, primaryMappingIds: ['m-old'] })
        await expect(Effect.runPromise(t.effect)).resolves.toBeDefined()
        expect(t.mappings.update).toHaveBeenCalledWith('m-old', {
            isPrimary: false,
        })
        // The new mapping is live immediately: the ingress is re-derived, not left for a deployment.
        expect(t.routes.syncServiceRoutes).toHaveBeenCalledWith('s1')
    })
})
