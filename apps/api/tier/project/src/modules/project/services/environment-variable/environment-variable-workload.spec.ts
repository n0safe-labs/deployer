import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ResourceNotFound } from '../../domain/project/project.errors'
import {
    EnvironmentVariableStore,
    type EnvironmentVariableRecord,
} from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'
import { VariableGroupStore } from '../../repositories/variable-group.repository'

import { EnvironmentVariableServiceImpl } from './environment-variable.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const API_SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const ORG_ID = 'org-tenant'

type Deps =
    | DatabasePort
    | ProjectStore
    | EnvironmentVariableStore
    | VariableGroupStore

function row(
    overrides: Partial<EnvironmentVariableRecord> &
        Pick<EnvironmentVariableRecord, 'key'>
): EnvironmentVariableRecord {
    return {
        id: `row-${overrides.key}`,
        serviceId: null,
        value: '',
        isSecret: false,
        previewValue: null,
        isPreview: false,
        description: null,
        isDynamic: false,
        template: null,
        resolutionStatus: 'resolved',
        resolutionError: null,
        lastResolved: null,
        resolvedValue: null,
        references: [],
        secretVersion: 1,
        previousValue: null,
        previousVersion: null,
        rotatedAt: null,
        ...overrides,
    }
}

function environment(
    id: string,
    name: string,
    kind: 'stable' | 'preview' | 'ephemeral' = 'stable'
) {
    return { id, name, kind, isActive: true, projectId: PROJECT_ID }
}

type ServiceRecord = {
    id: string
    name: string
    projectId: string
    port: number | null
    customDomains: string[]
    environmentVariables: Record<string, string> | null
    secretEnvironmentVariables: string[] | null
    environmentVariableScopes: Record<
        string,
        'build' | 'runtime' | 'both'
    > | null
}

function serviceRecord(overrides: Partial<ServiceRecord> = {}): ServiceRecord {
    return {
        id: SERVICE_ID,
        name: 'web',
        projectId: PROJECT_ID,
        port: 3000,
        customDomains: [],
        environmentVariables: null,
        secretEnvironmentVariables: null,
        environmentVariableScopes: null,
        ...overrides,
    }
}

function harness(
    options: {
        readonly projectOrganization?: string | null
        readonly environments?: readonly ReturnType<typeof environment>[]
        readonly projectSettings?: unknown
        readonly service?: ServiceRecord
        readonly servicesById?: Readonly<Record<string, ServiceRecord>>
        readonly edgesByService?: Readonly<Record<string, readonly unknown[]>>
        readonly rowsByEnv?: Readonly<
            Record<string, readonly EnvironmentVariableRecord[]>
        >
        readonly groups?: readonly unknown[]
    } = {}
) {
    const organizationId =
        options.projectOrganization === undefined
            ? ORG_ID
            : options.projectOrganization
    const environments = options.environments ?? [
        environment('env-production', 'production'),
    ]
    const rowsByEnv = options.rowsByEnv ?? {}
    const servicesById: Record<string, ServiceRecord> = {
        [SERVICE_ID]: options.service ?? serviceRecord(),
        ...(options.servicesById ?? {}),
    }
    const seenOrgs: string[] = []

    const projects = {
        findById: vi.fn((id: string) =>
            Effect.sync(() => {
                const org = currentOrganizationId()
                seenOrgs.push(`findById:${org}`)
                if (id !== PROJECT_ID || organizationId === null) return null
                if (org !== organizationId) return null
                return {
                    id: PROJECT_ID,
                    ownerId: 'user-1',
                    settings: options.projectSettings ?? null,
                }
            })
        ),
        findEnvironmentsByProject: vi.fn((id: string) =>
            Effect.sync(() => {
                const org = currentOrganizationId()
                seenOrgs.push(`findEnvironmentsByProject:${org}`)
                return id === PROJECT_ID && org === organizationId
                    ? environments
                    : []
            })
        ),
        findServiceEnvironmentLinksByProject: vi.fn(() => Effect.succeed([])),
    }
    const variables = {
        findService: vi.fn((id: string) =>
            Effect.succeed(servicesById[id] ?? null)
        ),
        findDependencyEdges: vi.fn((id: string) =>
            Effect.succeed((options.edgesByService?.[id] ?? []) as never)
        ),
        findByEnvironment: vi.fn((environmentId: string) =>
            Effect.sync(() => {
                const org = currentOrganizationId()
                seenOrgs.push(`findByEnvironment:${org}`)
                return org === organizationId
                    ? [...(rowsByEnv[environmentId] ?? [])]
                    : []
            })
        ),
    }
    const groups = {
        findAttachedForTarget: vi.fn(() =>
            Effect.succeed([...(options.groups ?? [])] as never)
        ),
    }
    const projectDb: {
        select: ReturnType<typeof vi.fn>
        transaction: ReturnType<typeof vi.fn>
    } = {
        select: vi.fn(() => ({
            from: vi.fn(() => ({
                where: vi.fn(() => ({
                    limit: vi.fn(() =>
                        Effect.succeed(
                            organizationId === null
                                ? []
                                : [{ organizationId }]
                        )
                    ),
                })),
            })),
        })),
        transaction: vi.fn((run: (tx: unknown) => unknown) => run(projectDb)),
    }
    const service = new EnvironmentVariableServiceImpl()
    const provided = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        effect.pipe(
            Effect.provideService(DatabasePort, { db: projectDb } as never),
            Effect.provideService(ProjectStore, projects as never),
            Effect.provideService(EnvironmentVariableStore, variables as never),
            Effect.provideService(VariableGroupStore, groups as never)
        )
    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise<A, E>(provided(effect))
    const fail = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(Effect.flip(provided(effect)))

    return {
        service,
        projects,
        variables,
        groups,
        projectDb,
        seenOrgs,
        run,
        fail,
    }
}

describe('EnvironmentVariableService.resolveForWorkload', () => {
    it('resolves under the project organization and masks secrets', async () => {
        const h = harness({
            projectSettings: {
                defaultEnvironmentVariables: { APP_MODE: 'production' },
            },
            rowsByEnv: {
                'env-production': [
                    row({ key: 'PUBLIC_URL', value: 'https://app.test' }),
                    row({
                        key: 'API_TOKEN',
                        value: 'super-secret-token',
                        isSecret: true,
                    }),
                ],
            },
        })

        const result = await h.run(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(result.environment).toEqual({
            id: 'env-production',
            name: 'production',
            kind: 'stable',
        })
        expect(result.entries).toEqual(
            expect.arrayContaining([
                {
                    key: 'APP_MODE',
                    source: 'project',
                    scope: 'runtime',
                    isSecret: false,
                    value: 'production',
                },
                {
                    key: 'PUBLIC_URL',
                    source: 'environment',
                    scope: 'runtime',
                    isSecret: false,
                    value: 'https://app.test',
                },
                {
                    key: 'API_TOKEN',
                    source: 'environment',
                    scope: 'runtime',
                    isSecret: true,
                    value: null,
                },
            ])
        )
        expect(JSON.stringify(result)).not.toContain('super-secret-token')
        expect(h.seenOrgs).toContain(`findEnvironmentsByProject:${ORG_ID}`)
        expect(h.seenOrgs).toContain(`findByEnvironment:${ORG_ID}`)
        expect(h.seenOrgs.every((entry) => entry.endsWith(`:${ORG_ID}`))).toBe(
            true
        )
    })

    it('matches the environment by id as well as by name', async () => {
        const h = harness()

        const result = await h.run(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'env-production',
            })
        )

        expect(result.environment).toEqual({
            id: 'env-production',
            name: 'production',
            kind: 'stable',
        })
    })

    it('fails ResourceNotFound when the project does not exist', async () => {
        const h = harness({ projectOrganization: null })

        const failure = await h.fail(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(failure).toBeInstanceOf(ResourceNotFound)
        expect(failure).toMatchObject({
            entity: 'Project',
            id: PROJECT_ID,
        })
    })

    it('fails ResourceNotFound when the service belongs to another project', async () => {
        const h = harness({
            service: serviceRecord({ projectId: 'other-project' }),
        })

        const failure = await h.fail(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(failure).toBeInstanceOf(ResourceNotFound)
        expect(failure).toMatchObject({
            entity: 'Service',
            id: SERVICE_ID,
        })
    })

    it('fails ResourceNotFound when the environment is missing from the project', async () => {
        const h = harness()

        const failure = await h.fail(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'staging',
            })
        )

        expect(failure).toBeInstanceOf(ResourceNotFound)
        expect(failure).toMatchObject({
            entity: 'Environment',
            id: 'staging',
        })
    })

    it('reuses the group layer and masks a group secret', async () => {
        const h = harness({
            rowsByEnv: {
                'env-production': [
                    row({ key: 'SHARED_KEY', value: 'from-environment' }),
                ],
            },
            groups: [
                {
                    groupId: 'group-1',
                    name: 'shared',
                    priority: 1,
                    variables: [
                        {
                            id: 'group-var-1',
                            key: 'SHARED_KEY',
                            value: 'from-group',
                            isSecret: false,
                            description: null,
                        },
                        {
                            id: 'group-var-2',
                            key: 'GROUP_SECRET',
                            value: 'group-secret-value',
                            isSecret: true,
                            description: null,
                        },
                    ],
                },
            ],
        })

        const result = await h.run(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(
            result.entries.find((entry) => entry.key === 'SHARED_KEY')
        ).toMatchObject({
            source: 'group',
            value: 'from-group',
            isSecret: false,
        })
        expect(
            result.entries.find((entry) => entry.key === 'GROUP_SECRET')
        ).toMatchObject({
            source: 'group',
            isSecret: true,
            value: null,
        })
        expect(JSON.stringify(result)).not.toContain('group-secret-value')
    })

    it('reuses dependency graph resolution against the edge target environment', async () => {
        const h = harness({
            environments: [
                environment('env-production', 'production'),
                environment('env-staging', 'staging'),
            ],
            servicesById: {
                [API_SERVICE_ID]: serviceRecord({
                    id: API_SERVICE_ID,
                    name: 'api',
                    port: 5432,
                }),
            },
            edgesByService: {
                [SERVICE_ID]: [
                    {
                        dependsOnServiceId: API_SERVICE_ID,
                        isRequired: true,
                        targetConfig: {
                            ...defaultServiceDependencyTargetConfig,
                            mode: 'staging',
                            environment: 'staging',
                        },
                    },
                ],
            },
            rowsByEnv: {
                'env-production': [
                    row({
                        key: 'DATABASE_URL',
                        value: '${{dep.api.DB_URL}}',
                        serviceId: SERVICE_ID,
                    }),
                ],
                'env-staging': [
                    row({
                        key: 'DB_URL',
                        value: 'postgres://staging/db',
                        serviceId: API_SERVICE_ID,
                    }),
                ],
            },
        })

        const result = await h.run(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(
            result.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({
            source: 'dependency',
            scope: 'runtime',
            isSecret: false,
            value: null,
        })
        expect(h.variables.findService).toHaveBeenCalledWith(API_SERVICE_ID)
    })

    it('drops build-only service variables', async () => {
        const h = harness({
            service: serviceRecord({
                environmentVariables: {
                    BUILD_FLAG: 'only-for-build',
                    RUNTIME_FLAG: 'runtime-value',
                },
                environmentVariableScopes: {
                    BUILD_FLAG: 'build',
                    RUNTIME_FLAG: 'runtime',
                },
            }),
        })

        const result = await h.run(
            h.service.resolveForWorkload({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )

        expect(
            result.entries.find((entry) => entry.key === 'RUNTIME_FLAG')
        ).toMatchObject({
            source: 'service',
            scope: 'runtime',
            value: 'runtime-value',
        })
        expect(result.entries.some((entry) => entry.key === 'BUILD_FLAG')).toBe(
            false
        )
        expect(JSON.stringify(result)).not.toContain('only-for-build')
    })
})
