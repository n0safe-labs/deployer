import { Context, Effect } from 'effect'

import type {
    BffProjectListQuery,
    ProjectDetailView,
    ProjectDomainRow,
    ProjectListView,
    ProjectMembersView,
    ProjectServiceRow,
    ProjectServiceView,
    ProjectVariablesView,
} from '@deployer/bff-contracts'
import type { ServiceListInput } from '@deployer/project-contracts'
import {
    parseSecretReferenceValue,
    secretReferenceText,
} from '@deployer/schema/global/project/secret-reference'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    optional,
    ScreenReadService,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import {
    ProjectNotFoundError,
    ProjectServiceNotFoundError,
} from '../projects.errors'
import {
    buildMembers,
    configString,
    iso,
    isoOrNull,
    latestPerService,
    toProjectListQuery,
    toProjectVariable,
    toSummary,
} from '../projects.mappers'

/** One page of releases wide enough to find each service's latest. */
const RELEASE_WINDOW = 100

/** Users are read for the first page of ids only: the service caps a page at 100. */
const USER_WINDOW = 100

function notChecked<T extends string>(
    sections: readonly Section[],
    allowed: readonly T[]
): T[] {
    return allowed.filter((name) =>
        sections.some((section) => section.name === name && !section.ok)
    )
}

function toDomainRow(domain: {
    id: string
    domain: string
    verificationStatus: ProjectDomainRow['verification']
    verificationMethod: ProjectDomainRow['verificationMethod']
    verificationToken: string
    isPrimary: boolean
    allowedSubdomains: string[]
    verifiedAt: string | Date | null
    lastVerificationAttempt: string | Date | null
}): ProjectDomainRow {
    return {
        id: domain.id,
        domain: domain.domain,
        verification: domain.verificationStatus,
        verificationMethod: domain.verificationMethod,
        verificationToken: domain.verificationToken,
        primary: domain.isPrimary,
        allowedSubdomains: domain.allowedSubdomains,
        verifiedAt: isoOrNull(domain.verifiedAt),
        lastCheckedAt: isoOrNull(domain.lastVerificationAttempt),
    }
}

/**
 * Every Projects read, composed from the project, runtime and identity services.
 *
 * The project row is the PRIMARY source of each screen: when it cannot be read
 * the procedure fails (404 or the service's own error) and the page says it could
 * not read the project. Everything around it is optional and named in `notChecked`.
 */
class ProjectsReadServiceImpl {
    /** The project's service quota and resource defaults, straight from the owner. */
    resourceConfig(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.getResourceConfig({
                params: { id: projectId },
            })
        })
    }

    list(query: BffProjectListQuery) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const page = yield* reads.listProjects(toProjectListQuery(query))
            const view: ProjectListView = {
                items: page.data.map(toSummary),
                total: page.meta.total,
            }
            return view
        })
    }

    /**
     * Services, paginated.
     *
     * The project service owns the filter grammar and the caller's project scope. This
     * maps each entity to the smaller row the services table and the CLI render; the
     * latest release is left null rather than making N extra runtime calls for a page.
     */
    listServices(query: ServiceListInput) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const page = yield* reads.listServices(query)
            const items: ProjectServiceRow[] = page.data.map((service) => ({
                id: service.id,
                name: service.name,
                description: service.description,
                type: service.type,
                providerId: service.providerId,
                port: service.port,
                active: service.isActive,
                state: service.state ?? 'active',
                revision: service.revision ?? 1,
                setup: service.setup ?? null,
                createdBy: service.createdBy ?? null,
                updatedAt: iso(service.updatedAt),
                latestRelease: null,
            }))
            return { data: items, meta: page.meta }
        })
    }

    detail(projectId: string, viewerId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const projects = yield* ProjectReadsPort
            const sections: Section[] = []

            const project = yield* reads.findProject(projectId)
            if (project === null) {
                return yield* new ProjectNotFoundError({ projectId })
            }

            const [services, environments, domains] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'services',
                        reads.listProjectServices(projectId)
                    ),
                    optional(
                        sections,
                        'environments',
                        projects.effect.project.listEnvironments({
                            params: { id: projectId },
                            query: {},
                        })
                    ),
                    optional(
                        sections,
                        'domains',
                        reads.listProjectDomains(projectId)
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const serviceRows = services?.data ?? []
            const releases =
                serviceRows.length === 0
                    ? null
                    : yield* optional(
                          sections,
                          'releases',
                          reads.listDeployments({
                              limit: RELEASE_WINDOW,
                              offset: 0,
                              filter: {
                                  serviceId: {
                                      operator: 'in' as const,
                                      value: serviceRows.map(
                                          (service) => service.id
                                      ),
                                  },
                              },
                          })
                      )
            const latest = latestPerService(releases?.data ?? [])

            const view: ProjectDetailView = {
                project: toSummary(project),
                viewerId,
                viewerIsOwner: project.ownerId === viewerId,
                services: serviceRows.map((service) => ({
                    id: service.id,
                    name: service.name,
                    description: service.description,
                    type: service.type,
                    providerId: service.providerId,
                    port: service.port,
                    active: service.isActive,
                    state: service.state ?? 'active',
                    revision: service.revision ?? 1,
                    setup: service.setup ?? null,
                    createdBy: service.createdBy ?? null,
                    updatedAt: iso(service.updatedAt),
                    latestRelease: latest.get(service.id) ?? null,
                })),
                environments: (environments?.environments ?? []).map(
                    (environment) => ({
                        id: environment.id,
                        name: environment.name,
                        slug: environment.slug,
                        kind: environment.kind,
                        description: environment.description,
                        active: environment.isActive,
                        requireApproval: environment.requireApproval,
                        status: environment.status,
                    })
                ),
                domains: (domains ?? []).map(toDomainRow),
                notChecked: notChecked(sections, [
                    'services',
                    'releases',
                    'environments',
                    'domains',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    /** The project's collaborator rows, straight from the owner (E02 `members.list`). */
    listMembers(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const { collaborators } =
                yield* projects.effect.project.getCollaborators({
                    params: { id: projectId },
                })
            return { members: collaborators }
        })
    }

    members(projectId: string, viewerId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const projects = yield* ProjectReadsPort
            const sections: Section[] = []

            const project = yield* reads.findProject(projectId)
            if (project === null) {
                return yield* new ProjectNotFoundError({ projectId })
            }
            const { collaborators } =
                yield* projects.effect.project.getCollaborators({
                    params: { id: projectId },
                })

            const ids = [
                ...new Set([
                    project.ownerId,
                    ...collaborators.map((c) => c.userId),
                ]),
            ].slice(0, USER_WINDOW)
            const users = yield* optional(
                sections,
                'names',
                reads.listUsers({
                    limit: USER_WINDOW,
                    offset: 0,
                    filter: { id: { operator: 'in' as const, value: ids } },
                })
            )

            const view: ProjectMembersView = {
                members: buildMembers(
                    {
                        ownerId: project.ownerId,
                        createdAt: project.createdAt,
                    },
                    collaborators,
                    users === null ? null : users.data
                ),
                viewerId,
                viewerIsOwner: project.ownerId === viewerId,
                notChecked: notChecked(sections, ['names'] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    service(projectId: string, serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const projects = yield* ProjectReadsPort
            const sections: Section[] = []

            const [project, service] = yield* Effect.all(
                [
                    reads.findProject(projectId),
                    reads.findService(serviceId),
                ] as const,
                { concurrency: 'unbounded' }
            )
            if (project === null) {
                return yield* new ProjectNotFoundError({ projectId })
            }
            if (service?.projectId !== projectId) {
                return yield* new ProjectServiceNotFoundError({
                    projectId,
                    serviceId,
                })
            }

            const [mappings, projectDomains, releases, impact] =
                yield* Effect.all(
                    [
                        optional(
                            sections,
                            'domains',
                            reads.listServiceDomains(serviceId)
                        ),
                        optional(
                            sections,
                            'projectDomains',
                            reads.listProjectDomains(projectId)
                        ),
                        optional(
                            sections,
                            'releases',
                            reads.listDeployments({
                                limit: 10,
                                offset: 0,
                                filter: {
                                    serviceId: {
                                        operator: 'eq' as const,
                                        value: serviceId,
                                    },
                                },
                            })
                        ),
                        optional(
                            sections,
                            'impact',
                            projects.effect.service.lifecycle.deletionImpact({
                                params: { id: serviceId },
                            })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const view: ProjectServiceView = {
                project: { id: project.id, name: project.name },
                service: {
                    id: service.id,
                    name: service.name,
                    description: service.description,
                    type: service.type,
                    providerId: service.providerId,
                    builderId: service.builderId,
                    port: service.port,
                    active: service.isActive,
                    state: service.state ?? 'active',
                    revision: service.revision ?? 1,
                    setup: service.setup ?? null,
                    createdBy: service.createdBy ?? null,
                    healthCheckPath: service.healthCheckPath,
                    sourceUrl: configString(
                        service.providerConfig,
                        'sourceUrl'
                    ),
                    branch: configString(service.providerConfig, 'branch'),
                    image: configString(service.providerConfig, 'image'),
                    providerConfig: service.providerConfig ?? null,
                    builderConfig: service.builderConfig ?? null,
                    sidecars: service.sidecars ?? null,
                    configFiles: service.configFiles ?? null,
                    patches: service.patches ?? null,
                    processes: service.processes ?? null,
                    portMappings: service.portMappings ?? null,
                    replicas: service.replicas ?? 1,
                    resourceLimits: service.resourceLimits ?? null,
                    restartPolicy: service.restartPolicy ?? null,
                    healthCheckInterval: service.healthCheckInterval ?? null,
                    healthCheckTimeout: service.healthCheckTimeout ?? null,
                    healthCheckRetries: service.healthCheckRetries ?? null,
                    healthCheckMethod: service.healthCheckMethod ?? null,
                    healthCheckScheme: service.healthCheckScheme ?? null,
                    healthCheckPort: service.healthCheckPort ?? null,
                    healthCheckStartPeriod:
                        service.healthCheckStartPeriod ?? null,
                    healthCheckExpectedStatus:
                        service.healthCheckExpectedStatus ?? null,
                    healthCheckCommand: service.healthCheckCommand ?? null,
                    parentId: service.parentId,
                    createdAt: iso(service.createdAt),
                    updatedAt: iso(service.updatedAt),
                },
                domains: (mappings ?? []).map((mapping) => ({
                    id: mapping.id,
                    projectDomainId: mapping.projectDomainId,
                    domain: mapping.domain,
                    subdomain: mapping.subdomain,
                    basePath: mapping.basePath,
                    url: mapping.fullUrl,
                    primary: mapping.isPrimary,
                    sslEnabled: mapping.sslEnabled,
                })),
                attachableDomains: (projectDomains ?? [])
                    .filter(
                        (domain) => domain.verificationStatus === 'verified'
                    )
                    .map((domain) => ({
                        id: domain.id,
                        domain: domain.domain,
                    })),
                releases: (releases?.data ?? []).map((run) => ({
                    id: run.id,
                    name: run.containerName ?? `run ${run.id.slice(0, 8)}`,
                    environment: run.environment,
                    status: run.status,
                    branch: run.sourceConfig?.branch ?? null,
                    commit: run.sourceConfig?.commitSha?.slice(0, 7) ?? null,
                    url: run.domainUrl,
                    createdAt: iso(run.createdAt),
                })),
                releasesTotal: releases?.meta.total ?? 0,
                impact:
                    impact === null
                        ? null
                        : {
                              children: impact.children.map((child) => ({
                                  id: child.id,
                                  name: child.name,
                              })),
                              dependents: impact.dependents.map((d) => ({
                                  id: d.serviceId,
                                  name: d.name,
                                  required: d.isRequired,
                              })),
                              volumes: impact.volumes.map((volume) => ({
                                  name: volume.name,
                                  mountPath: volume.mountPath,
                                  deletable: volume.deletable,
                              })),
                          },
                notChecked: notChecked(sections, [
                    'domains',
                    'projectDomains',
                    'releases',
                    'impact',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    serviceById(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            return yield* this.service(service.projectId, serviceId)
        })
    }

    serviceEnvironments(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const projects = yield* ProjectReadsPort
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            // The tree placement is the single model for "which environments this
            // service runs in". A service with no placement was never narrowed and
            // keeps every environment; one with placement exposes only the selected
            // declarations. The runtime enforces the same rule on the deploy path.
            const [list, tree] = yield* Effect.all(
                [
                    projects.effect.project.listEnvironments({
                        params: { id: service.projectId },
                    }),
                    optional(
                        [],
                        'environments',
                        projects.effect.group.tree({})
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const chosen =
                tree?.serviceEnvironments.find(
                    (entry) => entry.serviceId === serviceId
                )?.environmentIds ?? []
            const placedNames =
                chosen.length === 0
                    ? null
                    : new Set(
                          (tree?.environments ?? [])
                              .filter((entry) => chosen.includes(entry.id))
                              .map((entry) => entry.name)
                      )
            return {
                environments: list.environments
                    .filter(
                        (environment) =>
                            placedNames === null ||
                            placedNames.has(environment.name)
                    )
                    .map((environment) => ({
                        id: environment.id,
                        name: environment.name,
                        slug: environment.slug,
                        kind: environment.kind,
                        description: environment.description,
                        active: environment.isActive,
                        requireApproval: environment.requireApproval,
                        status: environment.status,
                    })),
            }
        })
    }

    serviceVariables(serviceId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            return yield* this.variables(
                service.projectId,
                environmentId,
                serviceId
            )
        })
    }

    variables(projectId: string, environmentId: string, serviceId?: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const projects = yield* ProjectReadsPort

            const project = yield* reads.findProject(projectId)
            if (project === null) {
                return yield* new ProjectNotFoundError({ projectId })
            }
            const [environment, list] = yield* Effect.all(
                [
                    projects.effect.project.getEnvironment({
                        params: { id: projectId, environmentId },
                    }),
                    projects.effect.project.listEnvironmentVariables({
                        params: { id: projectId, environmentId },
                    }),
                ] as const,
                { concurrency: 'unbounded' }
            )

            // E07 — secret references on FIXED rows. A whole-value
            // `${{secrets.NAME}}` names a declarative registry binding; the
            // read attaches only the pointer (name + what it resolves to),
            // never the bound plaintext, which no read resolves: substitution
            // happens solely in the runtime tier at deploy time. Dynamic rows
            // are excluded — their `${secrets.KEY}` tokens are same-scope
            // template lookups with their own semantics, untouched here.
            // Degraded paths, both reported as `resolvesTo: null` rather than
            // a guessed target: the registry leg fails (optional read), or no
            // binding exists for the name. A secret-FLAGGED fixed row is a
            // further degraded case: the project read returns `value: null`
            // and a bullet mask for it, so the pointer itself is not
            // recoverable here and no `secretReference` is attached — a
            // reference row should be stored non-secret (its stored text is
            // only a pointer, not credential material). `canRead` is omitted:
            // this read carries no caller identity, so asserting per-caller
            // readability would invent a rule; the governing rule is named by
            // `readRule` (variable reads require project read access,
            // enforced by the project service's delegated access check).
            const entries = list.variables.filter((variable) =>
                serviceId === undefined
                    ? variable.serviceId === null
                    : variable.serviceId === null ||
                      variable.serviceId === serviceId
            )
            const referenceNameOf = (
                variable: (typeof entries)[number]
            ): string | null => {
                if (variable.isDynamic) return null
                return (
                    parseSecretReferenceValue(variable.value) ??
                    parseSecretReferenceValue(variable.masked)
                )
            }
            const referencedNames = new Set<string>()
            for (const entry of entries) {
                const name = referenceNameOf(entry)
                if (name !== null) referencedNames.add(name)
            }
            const bindings =
                referencedNames.size === 0
                    ? null
                    : yield* optional(
                          [],
                          'secret registry',
                          projects.effect.declarative.secrets.list({
                              params: { projectId },
                          })
                      )
            const bindingByName = new Map(
                (bindings?.items ?? []).map((binding) => [
                    binding.name,
                    binding,
                ])
            )

            const view: ProjectVariablesView = {
                project: { id: project.id, name: project.name },
                environment: {
                    id: environment.id,
                    name: environment.name,
                    slug: environment.slug,
                    kind: environment.kind,
                    description: environment.description,
                    active: environment.isActive,
                    requireApproval: environment.requireApproval,
                    status: environment.status,
                },
                variables: entries.map((entry) => {
                    const mapped = toProjectVariable(entry)
                    const name = referenceNameOf(entry)
                    if (name === null) return mapped
                    const binding = bindingByName.get(name)
                    const text = secretReferenceText(name)
                    // Defence in depth for the no-plaintext invariant: a
                    // reference row's wire value is the canonical reference
                    // text, and any resolved-value surface is cleared, so no
                    // field of this row can carry bound plaintext to a reader
                    // even if an upstream entry arrived with one populated.
                    return {
                        ...mapped,
                        value: text,
                        masked: text,
                        template: null,
                        maskedResolved: null,
                        hasResolvedValue: false,
                        secretReference: {
                            name,
                            resolvesTo:
                                binding === undefined
                                    ? null
                                    : {
                                          environmentId: binding.environmentId,
                                          environmentName:
                                              binding.environmentName,
                                          variableKey: binding.key,
                                      },
                            readRule: 'project-read' as const,
                        },
                    }
                }),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }
}

export type ProjectsReadServiceShape = ProjectsReadServiceImpl

export class ProjectsReadService extends Context.Service<
    ProjectsReadService,
    ProjectsReadServiceShape
>()('bff/ProjectsReadService') {
    static readonly live = ProjectsReadServiceImpl
}
