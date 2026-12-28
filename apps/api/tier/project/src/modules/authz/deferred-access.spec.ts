import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { capabilitiesOfRole, type Permission } from '@deployer/auth/authz'
import {
    AccessPolicy,
    ProjectScope,
    type ScopeRef,
    type ScopeResolverShape,
    controllerDeclarations,
} from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    ProjectDomainRepository,
    type ProjectDomainRepositoryShape,
} from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'

import { ConfigRepoController } from '../config-repo/controllers/config-repo.controller'
import {
    ConfigRepoService,
    type ConfigRepoServiceShape,
} from '../config-repo/services/config-repo.service'
import { ServiceDomainController } from '../domain/controllers/service-domain.controller'
import {
    DomainServiceService,
    type DomainServiceServiceShape,
} from '../domain/services/domain-service/domain-service.service'
import { ProjectController } from '../project/controllers/project.controller'
import { ProjectStore } from '../project/repositories/project.repository'
import {
    ProjectService,
    type ProjectServiceShape,
} from '../project/services/project/project.service'
import { ServiceController } from '../service/controllers/service.controller'
import {
    ServiceService,
    type ServiceServiceShape,
} from '../service/services/service/service.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_DOMAIN_ID = '44444444-4444-4444-8444-444444444444'
const COMMIT_SHA = 'a'.repeat(40)

const rolePermissions: Readonly<Record<string, readonly Permission[]>> = {
    viewer: capabilitiesOfRole('viewer'),
    user: capabilitiesOfRole('user'),
    operator: capabilitiesOfRole('operator'),
    admin: capabilitiesOfRole('admin'),
    superAdmin: capabilitiesOfRole('superAdmin'),
}

const projectResolver: ScopeResolverShape = {
    kind: 'project',
    lineage: (id): Effect.Effect<readonly ScopeRef[]> =>
        Effect.succeed([{ kind: 'project', id }]),
    facts: () => Effect.succeed({}),
}

const policyStore = (
    grants: Readonly<Record<string, readonly Permission[]>> = {}
) => ({
    capabilities: (
        actor: { readonly role?: string },
        scope: { readonly kind: string; readonly id?: string }
    ) =>
        Effect.succeed({
            permissions:
                scope.kind === 'platform'
                    ? (rolePermissions[actor.role ?? 'user'] ?? [])
                    : (grants[`${scope.kind}:${scope.id ?? ''}`] ?? []),
            sources: [],
        }),
})

const auth = (role: string, user: Record<string, unknown> = {}) => ({
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role, ...user },
    },
})

const CONFIG_STATUS = {
    head: null,
    remoteUrl: null,
    dirty: false,
    policy: {
        trustedSigners: [],
        trustedAuthors: [],
        allowUntrusted: false,
    },
    revisionCount: 0,
}

const CONFIG_APPLY_RESULT = {
    commit: COMMIT_SHA,
    planHash: 'plan-hash',
    revisionId: null,
    applied: true,
    projects: [],
    appliedAt: null,
}

const DRAFT_FILES = [
    {
        path: 'projects/acme/project.yaml',
        content: 'project: acme',
    },
] as const

const CONFIG_PREVIEW = {
    files: DRAFT_FILES,
    fileDiff: [],
    previewHash: 'preview-hash',
    baseCommit: null,
    branch: 'main',
    mode: 'push' as const,
    dirty: false,
    canPublish: true,
    blockers: [],
}

const AVAILABILITY = {
    available: true,
    conflicts: [],
    suggestions: {
        availableBasePaths: [],
        message: 'This subdomain is available.',
    },
}

const configRepoController = new ConfigRepoController()
const projectController = new ProjectController()
const serviceController = new ServiceController()
const serviceDomainController = new ServiceDomainController()

function configContext(
    service: ConfigRepoServiceShape,
    authData: ReturnType<typeof auth> | Record<string, never>
) {
    const context = Context.make(ConfigRepoService, service).pipe(
        Context.add(AccessPolicy, {
            store: policyStore(),
            mode: 'enforce' as const,
        })
    )
    return { ...effectContext(context), ...authData }
}

const accessibleProjectIds = () => Effect.succeed([PROJECT_ID])

function projectContext(
    service: ProjectServiceShape,
    role: string,
    grants: Readonly<Record<string, readonly Permission[]>> = {}
) {
    const context = Context.make(ProjectService, service).pipe(
        Context.add(ProjectScope, projectResolver),
        Context.add(ProjectStore, {
            findAccessibleProjectIds: accessibleProjectIds,
        } as never),
        Context.add(AccessPolicy, {
            store: policyStore(grants),
            mode: 'enforce' as const,
        })
    )
    return { ...effectContext(context), ...auth(role) }
}

function serviceContext(
    service: ServiceServiceShape,
    role: string,
    grants: Readonly<Record<string, readonly Permission[]>> = {}
) {
    const context = Context.make(ServiceService, service).pipe(
        Context.add(ProjectScope, projectResolver),
        Context.add(AccessPolicy, {
            store: policyStore(grants),
            mode: 'enforce' as const,
        })
    )
    return { ...effectContext(context), ...auth(role) }
}

function domainContext(
    options: {
        readonly domain: { readonly id: string; readonly projectId: string } | null
        readonly service: DomainServiceServiceShape
        readonly role: string
    }
) {
    const domains = {
        findById: () => Effect.succeed(options.domain),
    } as unknown as ProjectDomainRepositoryShape
    const context = Context.make(ProjectDomainRepository, domains).pipe(
        Context.add(DomainServiceService, options.service),
        Context.add(ProjectScope, projectResolver),
        Context.add(AccessPolicy, {
            store: policyStore(),
            mode: 'enforce' as const,
        })
    )
    return { ...effectContext(context), ...auth(options.role) }
}

describe('deferred access cleanup request authorization', () => {
    it('declares every converted route as self-checked and leaves no deferred route', () => {
        const declarations = [
            ...controllerDeclarations(
                new ConfigRepoController(),
                'configRepo'
            ),
            ...controllerDeclarations(new ProjectController(), 'project'),
            ...controllerDeclarations(new ServiceController(), 'service'),
            ...controllerDeclarations(
                new ServiceDomainController(),
                'domain'
            ),
        ]
        const byPath = new Map(
            declarations.map(({ path, descriptor }) => [path, descriptor])
        )

        expect(
            declarations
                .filter(({ descriptor }) => descriptor.kind === 'deferred')
                .map(({ path }) => path)
        ).toEqual([])

        for (const path of [
            'configRepo.status',
            'configRepo.plan',
            'configRepo.drift',
            'configRepo.history',
            'configRepo.revisions',
            'configRepo.diff',
            'configRepo.restore',
            'configRepo.managed',
            'project.list',
            'project.streamQuery',
            'service.list',
            'service.catalog',
            'service.streamQuery',
            'domain.checkSubdomainAvailability',
        ]) {
            expect(byPath.get(path)?.kind).toBe('self')
        }

        for (const path of [
            'configRepo.apply',
            'configRepo.rollback',
            'configRepo.sync',
            'configRepo.publishPreview',
            'configRepo.publish',
        ]) {
            const descriptor = byPath.get(path)
            expect(descriptor?.kind).toBe('required')
            expect(
                descriptor?.kind === 'required'
                    ? descriptor.requirements.map(
                          (requirement) => requirement.permission
                      )
                    : []
            ).toEqual(['settings:manage'])
        }
    })

    it('refuses config-repo writes to viewer, user and operator before the service runs', async () => {
        const writes: readonly {
            readonly name: string
            readonly build: () => unknown
            readonly input: unknown
        }[] = [
            {
                name: 'apply',
                build: () => configRepoController.apply(),
                input: { commit: COMMIT_SHA, planHash: 'plan-hash' },
            },
            {
                name: 'rollback',
                build: () => configRepoController.rollback(),
                input: { toCommit: COMMIT_SHA },
            },
            {
                name: 'sync',
                build: () => configRepoController.sync(),
                input: { branch: 'main' },
            },
            {
                name: 'publishPreview',
                build: () => configRepoController.publishPreview(),
                input: { files: DRAFT_FILES },
            },
            {
                name: 'publish',
                build: () => configRepoController.publish(),
                input: {
                    files: DRAFT_FILES,
                    message: 'Update config',
                    previewHash: 'preview-hash',
                },
            },
        ]

        // These methods only produce valid payloads if reached; the declaration must refuse first.
        for (const role of ['viewer', 'user', 'operator']) {
            for (const write of writes) {
                const method = vi.fn(() =>
                    Effect.succeed(
                        write.name === 'publishPreview'
                            ? CONFIG_PREVIEW
                            : CONFIG_APPLY_RESULT
                    )
                )
                const service = {
                    [write.name]: method,
                } as unknown as ConfigRepoServiceShape
                await expect(
                    callProcedure(
                        write.build(),
                        write.input,
                        configContext(service, auth(role))
                    )
                ).rejects.toMatchObject({ code: 'FORBIDDEN' })
                expect(method).not.toHaveBeenCalled()
            }
        }
    })

    it('allows an admin to apply and preview a publish', async () => {
        const apply = vi.fn(() => Effect.succeed(CONFIG_APPLY_RESULT))
        const publishPreview = vi.fn(() => Effect.succeed(CONFIG_PREVIEW))
        const service = {
            apply,
            publishPreview,
        } as unknown as ConfigRepoServiceShape
        const context = configContext(service, auth('admin'))

        await expect(
            callProcedure(
                configRepoController.apply(),
                { commit: COMMIT_SHA, planHash: 'plan-hash' },
                context
            )
        ).resolves.toEqual(CONFIG_APPLY_RESULT)
        expect(apply).toHaveBeenCalledWith({
            commit: COMMIT_SHA,
            planHash: 'plan-hash',
            actor: { userId: 'u1', role: 'admin' },
        })

        await expect(
            callProcedure(
                configRepoController.publishPreview(),
                { files: DRAFT_FILES },
                context
            )
        ).resolves.toEqual(CONFIG_PREVIEW)
        expect(publishPreview).toHaveBeenCalledWith(
            expect.objectContaining({
                files: DRAFT_FILES,
                mode: 'push',
                message: 'Update config',
            })
        )
    })

    it('allows an authenticated user to read config-repo status', async () => {
        const status = vi.fn(() => Effect.succeed(CONFIG_STATUS))
        const service = { status } as unknown as ConfigRepoServiceShape

        await expect(
            callProcedure(
                configRepoController.status(),
                {},
                configContext(service, auth('user'))
            )
        ).resolves.toEqual(CONFIG_STATUS)
        expect(status).toHaveBeenCalledTimes(1)
    })

    it('refuses config-repo status anonymously', async () => {
        const status = vi.fn(() => Effect.succeed(CONFIG_STATUS))
        const service = { status } as unknown as ConfigRepoServiceShape

        await expect(
            callProcedure(
                configRepoController.status(),
                {},
                configContext(service, {})
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(status).not.toHaveBeenCalled()
    })

    it('refuses project.list, service.catalog and the subdomain check anonymously', async () => {
        await expect(
            callProcedure(projectController.list(), { query: {} }, {})
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(serviceController.catalog(), { query: {} }, {})
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                serviceDomainController.checkSubdomainAvailability(),
                {
                    projectDomainId: PROJECT_DOMAIN_ID,
                    subdomain: 'api',
                    basePath: null,
                },
                {}
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('refuses stream queries anonymously', async () => {
        await expect(
            callProcedure(
                projectController.streamQuery(),
                { query: { projectId: PROJECT_ID } },
                {}
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            callProcedure(
                serviceController.streamQuery(),
                { query: { projectId: PROJECT_ID } },
                {}
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('checks project membership on project and service stream queries', async () => {
        const stream = Effect.succeed({
            [Symbol.asyncIterator]: () => ({
                next: () => Promise.resolve({ done: true, value: undefined }),
            }),
        })
        const projectService = {
            streamQueryEvents: vi.fn(() => stream),
        } as unknown as ProjectServiceShape
        await expect(
            callProcedure(
                projectController.streamQuery(),
                { query: { projectId: PROJECT_ID } },
                projectContext(projectService, 'user')
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        const serviceService = {
            streamQueryEvents: vi.fn(() => stream),
        } as unknown as ServiceServiceShape
        const context = Context.make(ServiceService, serviceService).pipe(
            Context.add(ProjectScope, projectResolver),
            Context.add(ProjectStore, {
                findAccessibleProjectIds: accessibleProjectIds,
            } as never),
            Context.add(AccessPolicy, {
                store: policyStore(),
                mode: 'enforce' as const,
            })
        )
        await expect(
            callProcedure(
                serviceController.streamQuery(),
                { query: { projectId: PROJECT_ID } },
                { ...effectContext(context), ...auth('user') }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('refuses a project-scoped key on a self-checked read and allows a platform-scoped key', async () => {
        const status = vi.fn(() => Effect.succeed(CONFIG_STATUS))
        const service = { status } as unknown as ConfigRepoServiceShape

        await expect(
            callProcedure(
                configRepoController.status(),
                {},
                configContext(
                    service,
                    auth('viewer', {
                        credential: {
                            role: 'viewer',
                            scope: { type: 'project', projectId: PROJECT_ID },
                            permissions: [],
                        },
                    })
                )
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(status).not.toHaveBeenCalled()

        await expect(
            callProcedure(
                configRepoController.status(),
                {},
                configContext(
                    service,
                    auth('viewer', {
                        credential: {
                            role: 'viewer',
                            scope: { type: 'platform' },
                            permissions: [],
                        },
                    })
                )
            )
        ).resolves.toEqual(CONFIG_STATUS)
        expect(status).toHaveBeenCalledTimes(1)
    })

    it('lets an authenticated caller list projects with an empty result', async () => {
        const page = {
            data: [],
            meta: { total: 0, limit: 20, offset: 0, hasMore: false },
        }
        const listProjects = vi.fn(
            (_query: unknown, _actor: unknown) => Effect.succeed(page)
        )
        const service = { listProjects } as unknown as ProjectServiceShape

        await expect(
            callProcedure(
                projectController.list(),
                { query: {} },
                projectContext(service, 'viewer')
            )
        ).resolves.toEqual(page)
        expect(listProjects).toHaveBeenCalledTimes(1)
        expect(listProjects.mock.calls[0]?.[1]).toEqual({
            userId: 'u1',
            role: 'viewer',
        })
    })

    it('read-checks every returned project in project.list', async () => {
        const listProjects = vi.fn(() =>
            Effect.succeed({
                data: [{ id: PROJECT_ID }],
                meta: { total: 1, limit: 20, offset: 0, hasMore: false },
            })
        )
        const service = { listProjects } as unknown as ProjectServiceShape

        await expect(
            callProcedure(
                projectController.list(),
                { query: {} },
                projectContext(service, 'user')
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('lets an authenticated caller read the service catalog and list services', async () => {
        const page = {
            data: [],
            meta: { total: 0, limit: 20, offset: 0, hasMore: false },
        }
        const catalogServices = vi.fn(() =>
            Effect.succeed({ items: [], total: 0 })
        )
        const listServices = vi.fn(() => Effect.succeed(page))
        const service = {
            catalogServices,
            listServices,
        } as unknown as ServiceServiceShape

        await expect(
            callProcedure(
                serviceController.catalog(),
                { query: {} },
                serviceContext(service, 'viewer')
            )
        ).resolves.toEqual({ items: [], total: 0 })
        await expect(
            callProcedure(
                serviceController.list(),
                { query: {} },
                serviceContext(service, 'viewer')
            )
        ).resolves.toEqual(page)
        expect(catalogServices).toHaveBeenCalledTimes(1)
        expect(listServices).toHaveBeenCalledTimes(1)
    })

    it('read-checks returned services in the catalog', async () => {
        const catalogServices = vi.fn(() =>
            Effect.succeed({
                items: [{ id: SERVICE_ID, projectId: PROJECT_ID }],
                total: 1,
            })
        )
        const service = { catalogServices } as unknown as ServiceServiceShape

        await expect(
            callProcedure(
                serviceController.catalog(),
                { query: {} },
                serviceContext(service, 'user')
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('returns subdomain availability when the project domain is missing', async () => {
        const checkSubdomainAvailability = vi.fn(() =>
            Effect.succeed(AVAILABILITY)
        )
        const service = {
            checkSubdomainAvailability,
        } as unknown as DomainServiceServiceShape
        const context = domainContext({
            domain: null,
            service,
            role: 'user',
        })

        await expect(
            callProcedure(
                serviceDomainController.checkSubdomainAvailability(),
                {
                    projectDomainId: PROJECT_DOMAIN_ID,
                    subdomain: 'api',
                    basePath: null,
                },
                context
            )
        ).resolves.toEqual(AVAILABILITY)
        expect(checkSubdomainAvailability).toHaveBeenCalledTimes(1)
    })

    it('refuses subdomain availability on another project domain', async () => {
        const checkSubdomainAvailability = vi.fn(() =>
            Effect.succeed(AVAILABILITY)
        )
        const service = {
            checkSubdomainAvailability,
        } as unknown as DomainServiceServiceShape
        const context = domainContext({
            domain: { id: PROJECT_DOMAIN_ID, projectId: PROJECT_ID },
            service,
            role: 'user',
        })

        await expect(
            callProcedure(
                serviceDomainController.checkSubdomainAvailability(),
                {
                    projectDomainId: PROJECT_DOMAIN_ID,
                    subdomain: 'api',
                    basePath: null,
                },
                context
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(checkSubdomainAvailability).not.toHaveBeenCalled()
    })
})
