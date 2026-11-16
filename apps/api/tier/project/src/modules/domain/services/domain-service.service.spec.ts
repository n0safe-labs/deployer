import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { DomainConflictService } from '@deployer/shared/core/modules/domain/services/domain-conflict.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { DomainServiceServiceImpl } from './domain-service.service'

const now = new Date('2026-11-16T10:00:00.000Z')
const domain = (verified: boolean) => ({
    id: 'd1',
    projectId: 'p1',
    domain: 'a.example.com',
    verificationStatus: verified ? ('verified' as const) : ('pending' as const),
    verificationMethod: 'txt_record' as const,
    verificationToken: 'token',
    dnsRecordChecked: verified,
    lastVerificationAttempt: null,
    verifiedAt: verified ? now : null,
    allowedSubdomains: [],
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

function run(options: { verified?: boolean; belongs?: boolean } = {}) {
    const mappings = {
        serviceBelongsToProject: vi.fn(() =>
            Effect.succeed(options.belongs ?? true)
        ),
        create: vi.fn(),
        getFullUrl: vi.fn(),
        findBySubdomain: vi.fn(() => Effect.succeed([])),
    }
    const domains = {
        findById: vi.fn(() => Effect.succeed(domain(options.verified ?? true))),
    }
    const conflicts = { checkSubdomainAvailability: vi.fn() }
    const access = { assertProjectAccess: vi.fn(() => Effect.void) }

    return {
        mappings,
        effect: Effect.provide(
            new DomainServiceServiceImpl().addServiceDomain(input, 'u1'),
            Context.make(
                ServiceDomainMappingRepository,
                mappings as never
            ).pipe(
                Context.add(ProjectDomainRepository, domains as never),
                Context.add(DomainConflictService, conflicts as never),
                Context.add(ProjectAccessService, access as never),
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
})
