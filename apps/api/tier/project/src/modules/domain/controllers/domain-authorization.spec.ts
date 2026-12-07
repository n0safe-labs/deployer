import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { Permission } from '@deployer/auth/authz'
import {
    AccessPolicy,
    type ScopeRef,
    type ScopeResolverShape,
    ProjectScope,
    ServiceScope,
    auditController,
} from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    ProjectDomainRepository,
    type ProjectDomainRepositoryShape,
} from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'

import { ProjectDomainController } from './project-domain.controller'
import { ServiceDomainController } from './service-domain.controller'

/**
 * Request-level negative matrix for the domain controllers (`NET-098`).
 *
 * Domains are project-owned: a project domain is scoped by `params.projectId`, a service mapping by
 * `params.serviceId` (whose lineage is service -> project). The declarations are exercised under `enforce` against a
 * store that grants only what the role under test holds, so an outsider is refused by the real `decide` and a viewer is
 * refused on the writes — not by a name comparison in the test.
 *
 * `checkSubdomainAvailability` defers its check to the handler because the project is only known after loading the
 * domain; the repository below supplies that row, so the deferred `Project.require` is what refuses.
 */
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const DOMAIN_ID = '33333333-3333-4333-8333-333333333333'
const PROJECT_DOMAIN_ID = '44444444-4444-4444-8444-444444444444'
const MAPPING_ID = '55555555-5555-4555-8555-555555555555'

const projectResolver: ScopeResolverShape = {
    kind: 'project',
    lineage: (id): Effect.Effect<readonly ScopeRef[]> =>
        Effect.succeed([{ kind: 'project', id }]),
    facts: () => Effect.succeed({}),
}

const serviceResolver: ScopeResolverShape = {
    kind: 'service',
    lineage: (id): Effect.Effect<readonly ScopeRef[]> =>
        Effect.succeed([
            { kind: 'service', id },
            { kind: 'project', id: PROJECT_ID },
        ]),
    facts: () => Effect.succeed({}),
}

const projectDomainRepository = {
    findById: () =>
        Effect.succeed({ id: PROJECT_DOMAIN_ID, projectId: PROJECT_ID }),
} as unknown as ProjectDomainRepositoryShape

const storeOf = (grants: Readonly<Record<string, readonly Permission[]>>) => ({
    capabilities: (
        _actor: unknown,
        scope: { readonly kind: string; readonly id?: string }
    ) =>
        Promise.resolve({
            permissions: grants[`${scope.kind}:${scope.id ?? ''}`] ?? [],
            sources: [],
        }),
})

const contextFor = (
    role: string | undefined,
    grants: Readonly<Record<string, readonly Permission[]>>
) => {
    const effect = Context.make(ProjectScope, projectResolver).pipe(
        Context.add(ServiceScope, serviceResolver),
        Context.add(ProjectDomainRepository, projectDomainRepository),
        Context.add(AccessPolicy, {
            store: storeOf(grants),
            mode: 'enforce' as const,
        })
    )
    return {
        ...effectContext(effect),
        ...(role === undefined
            ? {}
            : {
                  auth: {
                      isLoggedIn: true,
                      session: { id: 's1' },
                      user: { id: 'u1', role },
                  },
              }),
    }
}

const VIEWER_GRANTS: Readonly<Record<string, readonly Permission[]>> = {
    [`project:${PROJECT_ID}`]: ['domain:read'],
    [`service:${SERVICE_ID}`]: ['domain:read'],
}

const projectController = new ProjectDomainController()
const serviceController = new ServiceDomainController()

type Route = {
    readonly name: string
    readonly build: () => unknown
    readonly input: unknown
    /** The viewer holds reads only, so every write refuses it. */
    readonly write: boolean
}

const projectRoutes: readonly Route[] = [
    {
        name: 'listProjectDomains',
        build: () => projectController.listProjectDomains(),
        input: { params: { projectId: PROJECT_ID } },
        write: false,
    },
    {
        name: 'getAvailableDomains',
        build: () => projectController.getAvailableDomains(),
        input: { params: { projectId: PROJECT_ID }, query: {} },
        write: false,
    },
    {
        name: 'getAvailableDomainsForService',
        build: () => projectController.getAvailableDomainsForService(),
        input: { params: { projectId: PROJECT_ID }, query: {} },
        write: false,
    },
    {
        name: 'addProjectDomain',
        build: () => projectController.addProjectDomain(),
        input: {
            params: { projectId: PROJECT_ID },
            body: { domain: 'example.com' },
        },
        write: true,
    },
    {
        name: 'updateProjectDomain',
        build: () => projectController.updateProjectDomain(),
        input: {
            params: { projectId: PROJECT_ID, domainId: DOMAIN_ID },
            body: {},
        },
        write: true,
    },
    {
        name: 'removeProjectDomain',
        build: () => projectController.removeProjectDomain(),
        input: { params: { projectId: PROJECT_ID, domainId: DOMAIN_ID } },
        write: true,
    },
    {
        name: 'verifyProjectDomain',
        build: () => projectController.verifyProjectDomain(),
        input: {
            params: { projectId: PROJECT_ID, domainId: DOMAIN_ID },
            body: {},
        },
        write: true,
    },
]

const serviceRoutes: readonly Route[] = [
    {
        name: 'checkSubdomainAvailability',
        build: () => serviceController.checkSubdomainAvailability(),
        input: {
            projectDomainId: PROJECT_DOMAIN_ID,
            subdomain: 'api',
            basePath: null,
        },
        write: false,
    },
    {
        name: 'listServiceDomains',
        build: () => serviceController.listServiceDomains(),
        input: { params: { serviceId: SERVICE_ID } },
        write: false,
    },
    {
        name: 'addServiceDomain',
        build: () => serviceController.addServiceDomain(),
        input: {
            params: { serviceId: SERVICE_ID },
            body: {
                projectDomainId: PROJECT_DOMAIN_ID,
                subdomain: 'api',
                basePath: null,
            },
        },
        write: true,
    },
    {
        name: 'updateServiceDomain',
        build: () => serviceController.updateServiceDomain(),
        input: {
            params: { serviceId: SERVICE_ID, mappingId: MAPPING_ID },
            body: {},
        },
        write: true,
    },
    {
        name: 'setPrimaryServiceDomain',
        build: () => serviceController.setPrimaryServiceDomain(),
        input: {
            params: { serviceId: SERVICE_ID, mappingId: MAPPING_ID },
            body: {},
        },
        write: true,
    },
    {
        name: 'removeServiceDomain',
        build: () => serviceController.removeServiceDomain(),
        input: {
            params: { serviceId: SERVICE_ID, mappingId: MAPPING_ID },
            body: {},
        },
        write: true,
    },
]

const routes = [
    ...projectRoutes.map((route) => ({
        ...route,
        path: `domain.${route.name}`,
    })),
    ...serviceRoutes.map((route) => ({
        ...route,
        path: `domain.${route.name}`,
    })),
]

const call = (route: Route, role: string | undefined) =>
    callProcedure(
        route.build(),
        route.input,
        contextFor(role, role === 'viewer' ? VIEWER_GRANTS : {})
    )

describe('domain request authorization (NET-098)', () => {
    it('declares access on every procedure and covers each one here', () => {
        expect(auditController(projectController, 'domain').undeclared).toEqual(
            []
        )
        expect(auditController(serviceController, 'domain').undeclared).toEqual(
            []
        )
        expect(routes.map((route) => route.path).sort()).toEqual(
            [
                ...auditController(projectController, 'domain').declared,
                ...auditController(serviceController, 'domain').declared,
            ].sort()
        )
    })

    it.each(routes)(
        'refuses $name to an anonymous caller (401)',
        async (route) => {
            await expect(
                callProcedure(route.build(), route.input, {})
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )

    it.each(routes)(
        'refuses $name to a non-member of the project (403)',
        async (route) => {
            await expect(call(route, 'user')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it.each(routes.filter((route) => route.write))(
        'refuses the write $name to a viewer (403)',
        async (route) => {
            await expect(call(route, 'viewer')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it('treats a caller with no grant as an outsider, not a member of every project', async () => {
        // `user` is a real signed-in role; the store returns nothing for it. If the scope resolver were skipped the
        // declaration would decide on the platform scope and a platform grant could leak in.
        await expect(
            callProcedure(
                projectController.listProjectDomains(),
                { params: { projectId: PROJECT_ID } },
                contextFor('user', {})
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
})
