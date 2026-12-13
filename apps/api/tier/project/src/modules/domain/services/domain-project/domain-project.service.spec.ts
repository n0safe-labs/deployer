import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ForbiddenError } from '@n0safe-labs/errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { DomainVerificationService } from '@deployer/shared/core/modules/domain/services/domain-verification/domain-verification.service'
import { ClusterSettings } from '@deployer/shared/core/modules/mesh-node/cluster-settings/cluster-settings'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { DomainRouteSync } from '@deployer/shared/core/modules/traefik/ports/domain-route-sync.port'

import { DomainProjectServiceImpl } from './domain-project.service'

const now = new Date('2026-11-16T10:00:00.000Z')

const row = {
    id: 'd1',
    projectId: 'p1',
    domain: 'a.example.com',
    verificationStatus: 'pending' as const,
    verificationMethod: 'txt_record' as const,
    verificationToken: 'token',
    dnsRecordChecked: false,
    lastVerificationAttempt: null,
    verifiedAt: null,
    allowedSubdomains: [],
    isPrimary: false,
    createdAt: now,
    updatedAt: now,
    metadata: {},
}

const instructions = {
    method: 'txt_record' as const,
    recordName: '_deployer-verify.a.example.com',
    recordValue: 'token',
    instructions: 'add the TXT record',
}

function world(
    overrides: Record<string, unknown> = {},
    domain = 'a.example.com'
) {
    const repository = {
        findByProjectAndDomain: vi.fn(() => Effect.succeed(null)),
        isVerifiedInOtherProject: vi.fn(() => Effect.succeed(false)),
        create: vi.fn((data: Record<string, unknown>) =>
            Effect.succeed({ ...row, ...data })
        ),
        findById: vi.fn(() => Effect.succeed(row)),
        ...overrides,
    }
    const verification = {
        generateVerificationToken: vi.fn(
            (domain: string) => `deployer-verify-test-${domain}`
        ),
        getVerificationInstructions: vi.fn(() => instructions),
        verifyProjectDomain: vi.fn(() =>
            Effect.succeed({
                success: false,
                status: 'pending' as const,
                message: 'waiting for DNS',
            })
        ),
        ...overrides,
    }
    const access = {
        assertProjectAccess: vi.fn(() => Effect.void),
    }
    const lanes = {
        getLanes: vi.fn(() =>
            Effect.succeed({
                private: { enabled: true, domain: 'deployer.localhost' },
                public: null,
            })
        ),
    }
    return {
        repository,
        verification,
        access,
        lanes,
        effect: Effect.provide(
            new DomainProjectServiceImpl().addProjectDomain(
                {
                    projectId: 'p1',
                    domain,
                    verificationMethod: 'cname_record',
                    allowedSubdomains: [],
                    isPrimary: false,
                },
                'u1'
            ),
            Context.make(ProjectDomainRepository, repository as never).pipe(
                Context.add(DomainVerificationService, verification as never),
                Context.add(ProjectAccessService, access as never),
                Context.add(IngressLanesService, lanes as never),
                Context.add(ClusterSettings, {
                    available: () => Effect.succeed(false),
                    readAll: () => Effect.succeed({}),
                    read: (_key: string, _schema: unknown, fallback: unknown) =>
                        Effect.succeed(fallback),
                    write: () => Effect.void,
                } as never),
                Context.add(DatabasePort, {} as never),
                Context.add(ProjectAccessRepository, {} as never)
            )
        ),
    }
}

describe('DomainProjectService.verifyProjectDomain', () => {
    function world(access: Record<string, unknown> = {}) {
        const accessService = {
            assertProjectAccess: vi.fn(() => Effect.void),
            ...access,
        }
        const verification = {
            verifyProjectDomain: vi.fn(() =>
                Effect.succeed({
                    success: true,
                    status: 'verified' as const,
                    message: 'Domain verified successfully',
                    verifiedAt: now,
                })
            ),
        }
        const repository = { findById: vi.fn(() => Effect.succeed(row)) }
        const mappings = {
            findByProjectDomainId: vi.fn(() => Effect.succeed([])),
        }
        const routes = {
            syncServiceRoutes: vi.fn(() => Effect.succeed({ success: true })),
        }
        return {
            access: accessService,
            verification,
            routes,
            effect: new DomainProjectServiceImpl()
                .verifyProjectDomain({
                    projectId: 'p1',
                    domainId: 'd1',
                    requesterId: 'u1',
                })
                .pipe(
                    Effect.provide(
                        Context.make(
                            ProjectAccessService,
                            accessService as never
                        ).pipe(
                            Context.add(
                                DomainVerificationService,
                                verification as never
                            ),
                            Context.add(
                                ProjectDomainRepository,
                                repository as never
                            ),
                            Context.add(
                                ServiceDomainMappingRepository,
                                mappings as never
                            ),
                            Context.add(DomainRouteSync, routes as never),
                            Context.add(DatabasePort, {} as never),
                            Context.add(ProjectAccessRepository, {} as never)
                        )
                    )
                ),
        }
    }

    it('authorizes the real requester and verifies the requested domain', async () => {
        const t = world()
        await Effect.runPromise(t.effect)

        expect(t.access.assertProjectAccess).toHaveBeenCalledWith(
            'p1',
            'u1',
            ['owner', 'maintainer'],
            expect.any(String)
        )
        expect(t.verification.verifyProjectDomain).toHaveBeenCalledWith(
            'p1',
            'd1'
        )
        // Nothing is mapped yet, so the sync has no route to touch.
        expect(t.routes.syncServiceRoutes).not.toHaveBeenCalled()
    })

    it('refuses a viewer before the verifier runs', async () => {
        const t = world({
            assertProjectAccess: vi.fn(() =>
                Effect.fail(new ForbiddenError('maintainer required'))
            ),
        })
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(
            /maintainer required/
        )
        expect(t.verification.verifyProjectDomain).not.toHaveBeenCalled()
    })
})

describe('DomainProjectService.addProjectDomain', () => {
    it('renders the verifier instructions and stores the canonical TXT method', async () => {
        const t = world()
        const result = await Effect.runPromise(t.effect)

        expect(result.verificationInstructions).toEqual(instructions)
        expect(t.verification.getVerificationInstructions).toHaveBeenCalledWith(
            'a.example.com',
            expect.any(String)
        )
        expect(t.repository.create).toHaveBeenCalledWith(
            expect.objectContaining({
                verificationMethod: 'txt_record',
                domain: 'a.example.com',
            })
        )
    })

    it('verifies immediately after creating the row', async () => {
        const t = world()
        await Effect.runPromise(t.effect)
        expect(t.verification.verifyProjectDomain).toHaveBeenCalledWith(
            'p1',
            'd1'
        )
    })

    it('refuses a domain another project already verified', async () => {
        const t = world({
            isVerifiedInOtherProject: () => Effect.succeed(true),
        })
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(
            /already owns domain/
        )
        expect(t.repository.create).not.toHaveBeenCalled()
    })

    it('rejects a platform-reserved host at add time (NET-006)', async () => {
        const t = world({}, 'api.deployer.localhost')
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(
            /reserved by the platform/
        )
        expect(t.repository.create).not.toHaveBeenCalled()
    })

    it('rejects the lane apex too', async () => {
        const t = world({}, 'deployer.localhost')
        await expect(Effect.runPromise(t.effect)).rejects.toThrow(
            /reserved by the platform/
        )
        expect(t.repository.create).not.toHaveBeenCalled()
    })
})
