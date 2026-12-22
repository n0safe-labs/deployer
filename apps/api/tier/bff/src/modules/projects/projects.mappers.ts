import type {
    ProjectLatestRelease,
    ProjectListQuery,
    ProjectMember,
    ProjectRoleName,
    ProjectSummary,
    ProjectVariable,
} from '@deployer/bff-contracts'
import type { ProjectDeploymentStrategyInput } from '@deployer/bff-contracts'
import {
    POD_PRIMARY_CONTAINER_NAME,
    type ServiceConfigFile,
    type ServicePatch,
    type ServicePortMapping,
    type ServiceProcess,
    type ServiceSidecar,
} from '@deployer/contracts-entities'
import type { ProjectListInput } from '@deployer/project-contracts'
import type { EnvironmentVariableEntry } from '@deployer/project-contracts/modules/project/environment-variables/shared'
import type { ServiceCreateInputInput } from '@deployer/project-contracts/modules/service/crud/create'

/** Pure mappers for the projects screens: no I/O, so each has a spec. */

export function iso(value: string | Date): string {
    return new Date(value).toISOString()
}

export function isoOrNull(
    value: string | Date | null | undefined
): string | null {
    return value === null || value === undefined ? null : iso(value)
}

// ── projects ─────────────────────────────────────────────────────────────────

/** The part of a project-with-stats row the summary reads. */
export interface ProjectStatsRow {
    id: string
    name: string
    description: string | null
    baseDomain: string | null
    archivedAt: string | null
    ownerId: string
    createdAt: string
    updatedAt: string
    _count: { services: number; environments: number; members: number }
    latestDeployment: {
        id: string
        status: ProjectLatestRelease['status']
        createdAt: string
    } | null
}

export function toSummary(row: ProjectStatsRow): ProjectSummary {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        baseDomain: row.baseDomain,
        archived: row.archivedAt !== null,
        ownerId: row.ownerId,
        services: row._count.services,
        environments: row._count.environments,
        members: row._count.members,
        latestRelease:
            row.latestDeployment === null
                ? null
                : {
                      id: row.latestDeployment.id,
                      status: row.latestDeployment.status,
                      createdAt: iso(row.latestDeployment.createdAt),
                  },
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

/**
 * The screen's query becomes the project service's query; defaults are applied here.
 *
 * `archived` always crosses as an equality filter (default `false`), so a bare
 * list never shows archived projects and the archived view is an explicit opt-in.
 */
export function toProjectListQuery(
    query: ProjectListQuery & { archived?: boolean }
): ProjectListInput {
    const search = query.search?.trim() ?? ''
    return {
        limit: query.limit ?? 20,
        offset: query.offset ?? 0,
        sortBy: query.sortBy ?? 'updatedAt',
        sortDirection: query.sortDirection ?? 'desc',
        filter: {
            archived: {
                operator: 'eq' as const,
                value: query.archived ?? false,
            },
            ...(search === ''
                ? {}
                : { name: { operator: 'ilike' as const, value: search } }),
        },
    }
}

// ── variables ────────────────────────────────────────────────────────────────

/**
 * One stored environment-variable row → the variables screen's wire shape.
 *
 * The resolved value deliberately never crosses this line: it is server-side
 * material, usually the credential itself, and only a workload receives it.
 * The editor gets the template, the outcome and `maskedResolved` — a
 * display-only placeholder produced server-side (a secret's mask included), so
 * nothing here invents or derives a value.
 */
export function toProjectVariable(
    variable: EnvironmentVariableEntry
): ProjectVariable {
    return {
        id: variable.id,
        serviceId: variable.serviceId ?? null,
        key: variable.key,
        isSecret: variable.isSecret,
        value: variable.isSecret ? null : variable.value,
        masked: variable.masked,
        hasValue: variable.hasValue,
        description: variable.description,
        previewOnly: variable.isPreview,
        isDynamic: variable.isDynamic,
        template: variable.template,
        resolutionStatus: variable.resolutionStatus,
        resolutionError: variable.resolutionError,
        lastResolved: variable.lastResolved,
        references: variable.references,
        maskedResolved: variable.maskedResolved,
        hasResolvedValue: variable.hasResolvedValue,
        secretVersion: variable.secretVersion,
        previousVersion: variable.previousVersion,
        hasPreviousValue: variable.hasPreviousValue,
        rotationPending: variable.rotationPending,
        rotatedAt: variable.rotatedAt,
        scanFindings: variable.scanFindings,
        valueRedacted: variable.valueRedacted,
    }
}

// ── releases ─────────────────────────────────────────────────────────────────

export interface ReleaseLike {
    id: string
    serviceId: string
    status: ProjectLatestRelease['status']
    createdAt: string
}

/** The newest release of each service, by `createdAt`, whatever order the page came in. */
export function latestPerService(
    releases: readonly ReleaseLike[]
): Map<string, ProjectLatestRelease> {
    const out = new Map<string, ProjectLatestRelease>()
    for (const release of releases) {
        const known = out.get(release.serviceId)
        if (
            known === undefined ||
            Date.parse(release.createdAt) > Date.parse(known.createdAt)
        ) {
            out.set(release.serviceId, {
                id: release.id,
                status: release.status,
                createdAt: iso(release.createdAt),
            })
        }
    }
    return out
}

// ── members ──────────────────────────────────────────────────────────────────

export interface CollaboratorLike {
    userId: string
    role: ProjectRoleName
    invitedAt: string
    acceptedAt: string | null
}

export interface UserLike {
    id: string
    name: string
    email: string
}

/**
 * The owner is `project.ownerId`, not a collaborator row, so the list adds one.
 * A collaborator row for the owner (after a transfer) wins: nobody appears twice.
 * Names are null when the identity service did not answer.
 */
export function buildMembers(
    project: { ownerId: string; createdAt: string },
    collaborators: readonly CollaboratorLike[],
    users: readonly UserLike[] | null
): ProjectMember[] {
    const byId = new Map((users ?? []).map((user) => [user.id, user]))
    const toMember = (
        userId: string,
        role: ProjectRoleName,
        invitedAt: string,
        acceptedAt: string | null
    ): ProjectMember => ({
        userId,
        name: byId.get(userId)?.name ?? null,
        email: byId.get(userId)?.email ?? null,
        role,
        isOwner: userId === project.ownerId,
        state: acceptedAt === null ? 'pending' : 'active',
        invitedAt: iso(invitedAt),
        acceptedAt: isoOrNull(acceptedAt),
    })

    const rows = collaborators.map((c) =>
        toMember(c.userId, c.role, c.invitedAt, c.acceptedAt)
    )
    if (rows.some((row) => row.userId === project.ownerId)) return rows
    return [
        toMember(
            project.ownerId,
            'owner',
            project.createdAt,
            project.createdAt
        ),
        ...rows,
    ]
}

// ── service creation ─────────────────────────────────────────────────────────

export type ServiceCreateGitProvider =
    'github' | 'gitlab' | 'bitbucket' | 'gitea'

export interface ServiceCreateFields {
    name: string
    description?: string | undefined
    source: 'git' | 'image'
    repositoryUrl?: string | undefined
    /** The GitHub app (or PAT) a private repository is cloned with. */
    providerAppId?: string | undefined
    /** Which git provider owns the repository; absent keeps the `github` default. */
    provider?: ServiceCreateGitProvider | undefined
    branch?: string | undefined
    dockerfilePath?: string | undefined
    image?: string | undefined
    port?: number | undefined
    healthCheckPath?: string | undefined
    kind?: 'application' | 'worker' | 'database' | undefined
    startCommand?: string | undefined
    memoryLimit?: string | undefined
    cpuLimit?: string | undefined
    restartPolicy?: 'none' | 'on-failure' | 'any' | undefined
    /** POD: extra containers; non-empty means the compose runner realizes the pod. */
    sidecars?: ServiceSidecar[] | undefined
    /** POD: files bind-mounted read-only in every container of the pod. */
    configFiles?: ServiceConfigFile[] | undefined
    /** FEAT-046: files written into the checkout before the builder runs. */
    patches?: ServicePatch[] | undefined
    /** PROJ-048: process roles (web/worker) run from the same image. */
    processes?: ServiceProcess[] | undefined
    /** PROJ-048: extra container ports / host-port mappings. */
    portMappings?: ServicePortMapping[] | undefined
    /** How a release replaces the running workload. */
    deploymentStrategy?: ProjectDeploymentStrategyInput | undefined
    /** `static` serves a publish dir; `compose` realizes the repository's compose file. */
    builder?:
        | 'auto'
        | 'dockerfile'
        | 'static'
        | 'compose'
        | 'nixpacks'
        | 'railpack'
        | 'buildpack'
        | undefined
    /** Compose builder: the file inside the repository and its profiles. */
    composeFile?: string | undefined
    composeProfiles?: string[] | undefined
    buildCommand?: string | undefined
    outputDir?: string | undefined
    indexFile?: string | undefined
    errorPage?: string | undefined
    buildImage?: string | undefined
    spaFallback?: boolean | undefined
    trailingSlash?: 'always' | 'never' | 'ignore' | undefined
    cleanUrls?: boolean | undefined
    cacheControl?:
        | {
              default?: string | undefined
              assets?: string | undefined
          }
        | undefined
    /** H07: optional persisted draft setup passed through on create. */
    draft?: ServiceCreateInputInput['draft']
}

/** True when the fields carry what the chosen source needs. */
export function hasServiceSource(fields: ServiceCreateFields): boolean {
    return fields.source === 'git'
        ? (fields.repositoryUrl ?? '').trim() !== ''
        : (fields.image ?? '').trim() !== ''
}

/**
 * The service-create body for the two sources the dashboard offers.
 *
 * `git` is a repository built with the manual runner (the Dockerfile builds it);
 * `image` is a prebuilt container image. The provider config requires a
 * `sourceUrl`, so an image service stores its reference there.
 */
export function buildServiceCreate(
    projectId: string,
    fields: ServiceCreateFields
): ServiceCreateInputInput {
    const image = (fields.image ?? '').trim()
    const repositoryUrl = (fields.repositoryUrl ?? '').trim()
    const isGit = fields.source === 'git'
    const providerConfig: Record<string, unknown> = {
        sourceUrl: isGit ? repositoryUrl : image,
        branch: (fields.branch ?? '').trim() || 'main',
        rootPath: '/',
        buildContext: '.',
        autoSyncEnabled: false,
        webhookEnabled: false,
        authSecretRef: 'default',
        ...(isGit && (fields.providerAppId ?? '').trim() !== ''
            ? { providerAppId: (fields.providerAppId ?? '').trim() }
            : {}),
        ...(isGit
            ? fields.dockerfilePath?.trim()
                ? { dockerfilePath: fields.dockerfilePath.trim() }
                : fields.builder === 'dockerfile'
                  ? { dockerfilePath: 'Dockerfile' }
                  : {}
            : { image }),
    }
    const startCommand = fields.startCommand?.trim() ?? ''
    // POD: only the compose runner starts a primary container plus sidecars and
    // mounts config files, so a pod is stored as a compose service. The primary
    // image is the provider's image; the runner derives the project name and
    // renders the pod instead of reading a compose file.
    const isStatic = fields.builder === 'static'
    const isCompose = fields.builder === 'compose'
    const toolchain =
        fields.builder === 'nixpacks' ||
        fields.builder === 'railpack' ||
        fields.builder === 'buildpack'
            ? fields.builder
            : null
    const pod =
        !isStatic &&
        !isCompose &&
        ((fields.sidecars?.length ?? 0) > 0 ||
            (fields.configFiles?.length ?? 0) > 0)
    const strategy = fields.deploymentStrategy
    // The strategy lives in builderConfig because it is service configuration,
    // not a runner mode: the resolver applies the environment's override and
    // seals the result into runtimeRunnerOptions for the runner that executes it.
    const strategyConfig: Record<string, unknown> =
        strategy === undefined
            ? { strategy: 'rolling' }
            : {
                  strategy: strategy.mode,
                  ...(strategy.progressDeadlineSeconds === undefined &&
                  strategy.drainSeconds === undefined &&
                  strategy.canaryPauseSeconds === undefined &&
                  strategy.maxUnavailable === undefined &&
                  strategy.maxSurge === undefined
                      ? {}
                      : {
                            strategyOptions: {
                                ...(strategy.progressDeadlineSeconds ===
                                undefined
                                    ? {}
                                    : {
                                          progressDeadlineSeconds:
                                              strategy.progressDeadlineSeconds,
                                      }),
                                ...(strategy.drainSeconds === undefined
                                    ? {}
                                    : {
                                          drainSeconds: strategy.drainSeconds,
                                      }),
                                ...(strategy.canaryPauseSeconds === undefined
                                    ? {}
                                    : {
                                          canaryPauseSeconds:
                                              strategy.canaryPauseSeconds,
                                      }),
                                ...(strategy.maxUnavailable === undefined
                                    ? {}
                                    : {
                                          maxUnavailable:
                                              strategy.maxUnavailable,
                                      }),
                                ...(strategy.maxSurge === undefined
                                    ? {}
                                    : { maxSurge: strategy.maxSurge }),
                            },
                        }),
                  ...(strategy.perEnvironment === undefined
                      ? {}
                      : {
                            environmentStrategies: strategy.perEnvironment,
                        }),
              }
    const staticConfig: Record<string, unknown> | null = isStatic
        ? {
              ...strategyConfig,
              // A static site has no old version to roll beside: the stored config
              // must say `recreate`, not the default `rolling`, or the owner's
              // static config schema rejects the create.
              strategy: 'recreate',
              networkMode: 'bridge',
              gracefulShutdownSeconds: 30,
              ports: [],
              volumeMounts: [],
              secretRefs: [],
              ...(fields.buildCommand?.trim()
                  ? { buildCommand: fields.buildCommand.trim() }
                  : {}),
              ...(fields.outputDir?.trim()
                  ? { outputDir: fields.outputDir.trim() }
                  : {}),
              ...(fields.indexFile?.trim()
                  ? { indexFile: fields.indexFile.trim() }
                  : {}),
              ...(fields.errorPage?.trim()
                  ? { errorPage: fields.errorPage.trim() }
                  : {}),
              ...(fields.buildImage?.trim()
                  ? { buildImage: fields.buildImage.trim() }
                  : {}),
              ...(fields.spaFallback === undefined
                  ? {}
                  : { spaFallback: fields.spaFallback }),
              ...(fields.trailingSlash === undefined
                  ? {}
                  : { trailingSlash: fields.trailingSlash }),
              ...(fields.cleanUrls === undefined
                  ? {}
                  : { cleanUrls: fields.cleanUrls }),
              ...(fields.cacheControl === undefined
                  ? {}
                  : { cacheControl: fields.cacheControl }),
          }
        : null
    const composeConfig: Record<string, unknown> | null = isCompose
        ? {
              ...strategyConfig,
              networkMode: 'bridge',
              gracefulShutdownSeconds: 30,
              profiles: [...(fields.composeProfiles ?? [])],
              environment: {},
              declaredServices: [],
              ...(fields.composeFile?.trim()
                  ? { composeFile: fields.composeFile.trim() }
                  : {}),
          }
        : null
    const builderConfig: Record<string, unknown> =
        composeConfig ??
        staticConfig ??
        (pod
            ? {
                  ...strategyConfig,
                  networkMode: 'bridge',
                  gracefulShutdownSeconds: 30,
                  profiles: [],
                  environment: {},
                  declaredServices: [
                      {
                          name: POD_PRIMARY_CONTAINER_NAME,
                          ...(image === '' ? {} : { image }),
                          ports: [],
                      },
                      ...(fields.sidecars ?? []).map((sidecar) => ({
                          name: sidecar.name,
                          image: sidecar.image,
                          ports: [],
                      })),
                  ],
              }
            : {
                  ...strategyConfig,
                  networkMode: 'bridge',
                  gracefulShutdownSeconds: 30,
                  args: [],
                  ports: fields.port === undefined ? [] : [fields.port],
                  volumeMounts: [],
                  secretRefs: [],
                  ...(toolchain === null ? {} : { builder: toolchain }),
                  ...(startCommand === '' ? {} : { startCommand }),
              })
    const memory = fields.memoryLimit?.trim() ?? ''
    const cpu = fields.cpuLimit?.trim() ?? ''
    const description = fields.description?.trim() ?? ''
    const health = fields.healthCheckPath?.trim() ?? ''
    return {
        projectId,
        name: fields.name.trim(),
        type: fields.kind ?? 'application',
        providerId: isGit
            ? (fields.provider ?? 'github')
            : 'container-registry',
        providerConfig:
            providerConfig as ServiceCreateInputInput['providerConfig'],
        builderId: isCompose
            ? 'compose'
            : isStatic
              ? 'static'
              : pod
                ? 'compose'
                : 'manual',
        builderConfig:
            builderConfig as ServiceCreateInputInput['builderConfig'],
        ...(fields.sidecars === undefined ? {} : { sidecars: fields.sidecars }),
        ...(fields.configFiles === undefined
            ? {}
            : { configFiles: fields.configFiles }),
        ...(fields.patches === undefined ? {} : { patches: fields.patches }),
        ...(fields.processes === undefined
            ? {}
            : { processes: fields.processes }),
        ...(fields.portMappings === undefined
            ? {}
            : { portMappings: fields.portMappings }),
        ...(description === '' ? {} : { description }),
        ...(memory === '' && cpu === ''
            ? {}
            : {
                  resourceLimits: {
                      ...(memory === '' ? {} : { memory }),
                      ...(cpu === '' ? {} : { cpu }),
                  },
              }),
        ...(fields.restartPolicy === undefined
            ? {}
            : { restartPolicy: { condition: fields.restartPolicy } }),
        ...(fields.port === undefined
            ? isStatic || isCompose
                ? { port: 80 }
                : {}
            : { port: fields.port }),
        ...(fields.draft === undefined ? {} : { draft: fields.draft }),
        ...(health === ''
            ? {}
            : {
                  healthCheckPath: health,
                  healthCheckInterval: 30,
                  healthCheckTimeout: 10,
                  healthCheckRetries: 3,
              }),
    }
}

/** A provider config's string field, or null when absent or not a string. */
export function configString(
    config: unknown,
    key: 'sourceUrl' | 'branch' | 'image'
): string | null {
    if (typeof config !== 'object' || config === null) return null
    const value = (config as Record<string, unknown>)[key]
    return typeof value === 'string' && value !== '' ? value : null
}
