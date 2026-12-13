import { createHash, timingSafeEqual } from 'node:crypto'

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

import {
    PROJECT_TRANSFER_LIMITS,
    PROJECT_TRANSFER_SCHEMA_VERSION,
    PROJECT_TRANSFER_SECRET_PLACEHOLDER,
    projectTransferDocumentSchema,
    projectTransferFormatSchema,
    type ProjectTransferDocument,
    type ProjectTransferDeploymentRule,
    type ProjectTransferDomain,
    type ProjectTransferFormat,
    type ProjectTransferGroup,
    type ProjectTransferRequiredSecret,
    type ProjectTransferSchedule,
    type ProjectTransferService,
    type ProjectTransferServiceRuntime,
} from '@deployer/project-contracts/modules/project-transfer/index'

import { ProjectInvalid } from '../project/domain/project/project.errors'

/**
 * The portable document: reading a live snapshot into `deployer.project-export/v1`,
 * canonicalising it for the checksum, and parsing an upload back.
 *
 * ── WHY THE FILES ARE SANITIZED, NOT FILTERED FIELD BY FIELD ────────────────
 * A project carries free-form JSONB in settings and runner configs. A field-by-field
 * allowlist goes stale the first time a feature adds a nested override, and that
 * stale entry is exactly where a credential leaks. The walker below keeps unknown
 * config, strips values under credential-shaped keys (with an allowlist for REFERENCE
 * keys that name a secret without containing one), and rewrites URL passwords. A
 * secret therefore never crosses the export boundary even if nobody remembered its
 * field name.
 */

/** The parts of a project row an export reads. */
export type TransferProjectSnapshot = {
    id: string
    name: string
    description: string | null
    baseDomain: string | null
    network: unknown
    settings: unknown
}

export type TransferGroupSettingSnapshot = {
    key: string
    value: unknown
    enforced: boolean
    envKind: string | null
}

export type TransferGroupSnapshot = {
    id: string
    parentId: string | null
    projectId: string | null
    name: string
    slug: string
    description: string | null
    reserved: boolean
    settings: readonly TransferGroupSettingSnapshot[]
    allows: readonly {
        key: string
        envKind: string | null
        allow: unknown
    }[]
    environments: readonly {
        name: string
        kind: string
        order: number
        enforced: boolean
    }[]
    blueprint: {
        stack: string | null
        primitive: string | null
        builder: string | null
        runnerKind: string | null
        tier: string | null
        owner: string | null
    } | null
}

export type TransferEnvironmentSnapshot = {
    id: string
    name: string
    kind: 'stable' | 'preview' | 'ephemeral'
    description: string | null
    rules: unknown
    trigger: unknown
    domainConfig: unknown
    deploymentConfig: unknown
    metadata: unknown
    requireApproval: boolean
}

export type TransferEnvironmentVariableSnapshot = {
    environmentId: string
    key: string
    value: string
    isSecret: boolean
    isPreview: boolean
    description: string | null
}

export type TransferServiceSnapshot = {
    id: string
    projectId: string
    groupId: string | null
    parentId: string | null
    name: string
    description: string | null
    type: string
    providerId: string
    providerConfig: Record<string, unknown> | null
    builderId: string
    builderConfig: Record<string, unknown> | null
    port: number | null
    processes: unknown
    portMappings: unknown
    sidecars: unknown
    configFiles: unknown
    replicas: number
    restartPolicy: unknown
    resourceLimits: unknown
    healthCheckPath: string | null
    healthCheckInterval: number | null
    healthCheckTimeout: number | null
    healthCheckRetries: number | null
    healthCheckMethod: string | null
    healthCheckScheme: string | null
    healthCheckHost: string | null
    healthCheckPort: number | null
    healthCheckStartPeriod: number | null
    healthCheckExpectedStatus: number | null
    healthCheckExpectedText: string | null
    healthCheckCommand: string | null
    deploymentRetention: Record<string, unknown> | null
    traefikConfig: unknown
    customDomains: string[] | null
    network: unknown
    implementsContract: unknown
    preview: unknown
    metadata: Record<string, unknown> | null
    isActive: boolean
    environmentVariables: Record<string, string> | null
    secretEnvironmentVariables: string[] | null
    environmentVariableScopes: Record<string, string> | null
}

export type TransferScheduleSnapshot = {
    id: string
    serviceId: string
    name: string
    enabled: boolean
    scheduleKind: 'cron' | 'interval'
    expression: string
    timezone: string
    overlap: 'skip' | 'allow' | 'replace'
    command: string | null
    steps:
        | readonly {
              name: string
              image?: string | null
              command?: string | null
              env?: Record<string, string> | null
              timeoutSeconds?: number | null
          }[]
        | null
    retries: number
    timeoutSeconds: number
    ttlSeconds: number
}

export type TransferDeploymentRuleSnapshot = {
    id: string
    projectId: string
    name: string
    description: string | null
    priority: number
    isActive: boolean
    event: ProjectTransferDeploymentRule['event']
    branchPattern: string | null
    tagPattern: string | null
    pathConditions: {
        include?: string[]
        exclude?: string[]
        requireAll?: boolean
    } | null
    customCondition: string | null
    action: 'deploy' | 'preview' | 'skip'
    deploymentStrategy: string | null
    customStrategyScript: string | null
    bypassCache: boolean
}

export type TransferProjectDomainSnapshot = {
    id: string
    domain: string
    isPrimary: boolean
    allowedSubdomains: string[]
    verificationMethod: string
}

export type TransferServiceDomainSnapshot = {
    id: string
    serviceId: string
    projectDomainId: string
    domain: string
    subdomain: string | null
    basePath: string | null
    isPrimary: boolean
    sslEnabled: boolean
    sslProvider: string
}

export type TransferEnvironmentLinkSnapshot = {
    serviceId: string
    environmentId: string
    isEnabled: boolean
    overrides: unknown
}

export type TransferDependencySnapshot = {
    serviceId: string
    dependsOnServiceId: string
    isRequired: boolean
}

export type ProjectTransferSnapshot = {
    project: TransferProjectSnapshot
    groups: readonly TransferGroupSnapshot[]
    environments: readonly TransferEnvironmentSnapshot[]
    environmentVariables: readonly TransferEnvironmentVariableSnapshot[]
    services: readonly TransferServiceSnapshot[]
    schedules: readonly TransferScheduleSnapshot[]
    projectDomains: readonly TransferProjectDomainSnapshot[]
    serviceDomains: readonly TransferServiceDomainSnapshot[]
    deploymentRules: readonly TransferDeploymentRuleSnapshot[]
    environmentLinks: readonly TransferEnvironmentLinkSnapshot[]
    dependencies: readonly TransferDependencySnapshot[]
}

/** A redaction found while sanitizing: the path and what kind of secret it was. */
type Redaction = { path: string; key: string }

/**
 * Keys whose VALUE is a reference, not a secret. `authSecretRef` is
 * `default`/`none`; `secretRefs` is a list of names resolved at build time.
 * Matching these by the generic credential pattern would delete a working config.
 */
const REFERENCE_KEYS = new Set([
    'authSecretRef',
    'secretRefs',
    'buildSecrets',
    'credentialRef',
    'certSecretRef',
])

const CREDENTIAL_KEY =
    /(password|passwd|secret|token|credential|api[_-]?key|private[_-]?key|(^|[._-])pass($|[._-])|pwd)/i

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `scheme://user:password@host` → the password becomes the placeholder. */
function redactUrlPassword(value: string): {
    value: string
    redacted: boolean
} {
    let redacted = false
    const next = value.replace(
        /(\/\/[^:/@\s]+:)([^@\s/]+)(@)/g,
        (_match, prefix: string, _secret: string, suffix: string) => {
            redacted = true
            return `${prefix}${PROJECT_TRANSFER_SECRET_PLACEHOLDER}${suffix}`
        }
    )
    return { value: next, redacted }
}

/**
 * Walk free-form config and remove credentials. Arrays keep their shape;
 * credential-shaped keys are dropped (a placeholder in a typed field could be
 * interpreted as a value), and URL passwords become the placeholder because
 * removing them would produce an invalid URL.
 */
export function sanitizeForExport(
    value: unknown,
    path = '',
    redactions: Redaction[] = []
): unknown {
    if (typeof value === 'string') {
        const result = redactUrlPassword(value)
        if (result.redacted) {
            redactions.push({ path: `${path} (url password)`, key: 'url' })
        }
        return result.value
    }
    if (Array.isArray(value)) {
        return value.map((entry, index) =>
            sanitizeForExport(entry, `${path}[${String(index)}]`, redactions)
        )
    }
    if (!isRecord(value)) return value

    const output: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        const entryPath = path === '' ? key : `${path}.${key}`
        if (CREDENTIAL_KEY.test(key) && !REFERENCE_KEYS.has(key)) {
            redactions.push({ path: entryPath, key })
            continue
        }
        output[key] = sanitizeForExport(entry, entryPath, redactions)
    }
    return output
}

function requiredFromRedactions(
    redactions: readonly Redaction[],
    resource: ProjectTransferRequiredSecret['resource'],
    resourceKey: string | null
): ProjectTransferRequiredSecret[] {
    return [...new Set(redactions.map((entry) => entry.path))].map((path) => ({
        resource,
        resourceKey,
        key: path,
        value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
    }))
}

function dedupeRequiredSecrets(
    secrets: readonly ProjectTransferRequiredSecret[]
): ProjectTransferRequiredSecret[] {
    const seen = new Set<string>()
    const unique: ProjectTransferRequiredSecret[] = []
    for (const secret of secrets) {
        const key = `${secret.resource}:${secret.resourceKey ?? ''}:${secret.key}`
        if (seen.has(key)) continue
        seen.add(key)
        unique.push(secret)
    }
    return unique
}

function slugify(value: string): string {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 120) || 'project'
    )
}

function stripStorageLimit(
    limits: Record<string, unknown> | null
): ProjectTransferServiceRuntime['resourceLimits'] {
    if (limits === null) return null
    const { storage: _storage, ...rest } = limits
    return rest
}

function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalize)
    if (!isRecord(value)) return value
    return Object.fromEntries(
        Object.keys(value)
            .sort()
            .map((key) => [key, canonicalize(value[key])])
    )
}

/** Stable JSON: keys sorted at every level, so two equal documents hash equally. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalize(value))
}

export function checksumOf(document: Record<string, unknown>): string {
    const digest = createHash('sha256')
        .update(canonicalJson(document))
        .digest('hex')
    return `sha256:${digest}`
}

/** Add the checksum over everything else, returning the validated document. */
export function sealProjectTransferDocument(
    document: Omit<ProjectTransferDocument, 'checksum'> & {
        checksum?: string
    }
): ProjectTransferDocument {
    // Parse FIRST so Zod's defaults are part of the hashed bytes. A document
    // serialized from the returned value and parsed again therefore hashes the
    // same object; computing over the pre-default input would make an export
    // fail its own checksum for every optional field.
    const parsed = projectTransferDocumentSchema.parse({
        ...document,
        checksum: `sha256:${'0'.repeat(64)}`,
    })
    const { checksum: _checksum, ...rest } = parsed
    return { ...parsed, checksum: checksumOf(rest) }
}

/**
 * Verify the checksum over the document as received, before defaults are filled.
 * A mismatch means the file changed after export; importing it would write a
 * different project than the one the operator reviewed.
 */
export function verifyProjectTransferChecksum(
    document: Record<string, unknown>
): boolean {
    const declared = document.checksum
    if (typeof declared !== 'string') return false
    const { checksum: _checksum, ...rest } = document
    const actual = checksumOf(rest)
    const left = Buffer.from(declared)
    const right = Buffer.from(actual)
    return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Read a live project snapshot into the portable document.
 *
 * Exported as a pure function: the store reads a snapshot, this turns it into the
 * document, and the service serializes it. Tests can build a document without a
 * database, and the same function is the clone's first half.
 */
export function buildProjectTransferDocument(input: {
    snapshot: ProjectTransferSnapshot
    exportedAt?: Date
    includeServiceIds?: ReadonlySet<string>
    includeServiceNames?: ReadonlySet<string>
    domainSuffix?: string
}): ProjectTransferDocument {
    const { snapshot } = input
    const project = snapshot.project
    const requiredSecrets: ProjectTransferRequiredSecret[] = []

    // 1) Groups. The project's own root group is included as `projectRoot` so a
    // target can map it instead of creating a second root.
    const root =
        snapshot.groups.find((group) => group.projectId === project.id) ??
        undefined
    const groupsById = new Map(
        snapshot.groups.map((group) => [group.id, group])
    )
    const descendant = (group: TransferGroupSnapshot): boolean => {
        let current: TransferGroupSnapshot | undefined = group
        const seen = new Set<string>()
        while (current !== undefined && !seen.has(current.id)) {
            seen.add(current.id)
            if (current.id === root?.id) return true
            current =
                current.parentId === null
                    ? undefined
                    : groupsById.get(current.parentId)
        }
        return false
    }
    const scopedGroups =
        root === undefined
            ? []
            : snapshot.groups.filter(
                  (group) => group.id === root.id || descendant(group)
              )

    const rootKey = root?.id ?? 'project-root'
    const groupKeys = new Set(scopedGroups.map((group) => group.id))
    const documentGroups: ProjectTransferGroup[] = []
    if (root === undefined) {
        documentGroups.push({
            key: rootKey,
            parentKey: null,
            projectRoot: true,
            name: project.name,
            slug: slugify(project.name),
            description: project.description,
            settings: [],
            allows: [],
            environments: [],
            blueprint: null,
        })
    }
    for (const group of scopedGroups) {
        if (group.reserved && group.id !== root?.id) continue
        const settings: TransferGroupSettingSnapshot[] = []
        for (const setting of group.settings) {
            const redactions: Redaction[] = []
            const value = sanitizeForExport(
                setting.value,
                `${group.name}.${setting.key}`,
                redactions
            )
            if (redactions.length > 0) {
                requiredSecrets.push(
                    ...requiredFromRedactions(redactions, 'group', group.id)
                )
                continue
            }
            settings.push({ ...setting, value })
        }
        const allows: ProjectTransferGroup['allows'] = []
        for (const allow of group.allows) {
            const redactions: Redaction[] = []
            const value = sanitizeForExport(
                allow.allow,
                `${group.name}.${allow.key}.allow`,
                redactions
            )
            if (redactions.length > 0) {
                requiredSecrets.push(
                    ...requiredFromRedactions(redactions, 'group', group.id)
                )
                continue
            }
            allows.push({ ...allow, allow: value })
        }
        documentGroups.push({
            key: group.id,
            parentKey:
                group.parentId !== null && groupKeys.has(group.parentId)
                    ? group.parentId
                    : null,
            projectRoot: group.id === root?.id,
            name: group.name,
            slug: group.slug,
            description: group.description,
            settings,
            allows,
            environments: group.environments.map((environment) => ({
                ...environment,
            })),
            blueprint: group.blueprint,
        })
    }

    // 2) Services. A clone subsets the roots it names, then closes over children.
    const selectedRoots = new Set<string>()
    for (const service of snapshot.services) {
        if (
            (input.includeServiceIds === undefined ||
                input.includeServiceIds.has(service.id)) &&
            (input.includeServiceNames === undefined ||
                input.includeServiceNames.has(service.name))
        ) {
            selectedRoots.add(service.id)
        }
    }
    const selected = new Set(selectedRoots)
    let grew = true
    while (grew) {
        grew = false
        for (const service of snapshot.services) {
            if (
                !selected.has(service.id) &&
                service.parentId !== null &&
                selected.has(service.parentId)
            ) {
                selected.add(service.id)
                grew = true
            }
        }
    }
    const services = snapshot.services.filter((service) =>
        selected.has(service.id)
    )
    const serviceKeys = new Set(services.map((service) => service.id))

    const environmentById = new Map(
        snapshot.environments.map((environment) => [
            environment.id,
            environment,
        ])
    )
    const schedulesByService = new Map<string, TransferScheduleSnapshot[]>()
    for (const schedule of snapshot.schedules) {
        if (!serviceKeys.has(schedule.serviceId)) continue
        const list = schedulesByService.get(schedule.serviceId) ?? []
        list.push(schedule)
        schedulesByService.set(schedule.serviceId, list)
    }
    const domainsByService = new Map<string, TransferServiceDomainSnapshot[]>()
    for (const mapping of snapshot.serviceDomains) {
        if (!serviceKeys.has(mapping.serviceId)) continue
        const list = domainsByService.get(mapping.serviceId) ?? []
        list.push(mapping)
        domainsByService.set(mapping.serviceId, list)
    }
    const linksByService = new Map<string, TransferEnvironmentLinkSnapshot[]>()
    for (const link of snapshot.environmentLinks) {
        if (!serviceKeys.has(link.serviceId)) continue
        const list = linksByService.get(link.serviceId) ?? []
        list.push(link)
        linksByService.set(link.serviceId, list)
    }
    const dependenciesByService = new Map<
        string,
        TransferDependencySnapshot[]
    >()
    for (const dependency of snapshot.dependencies) {
        if (!serviceKeys.has(dependency.serviceId)) continue
        if (!serviceKeys.has(dependency.dependsOnServiceId)) continue
        const list = dependenciesByService.get(dependency.serviceId) ?? []
        list.push(dependency)
        dependenciesByService.set(dependency.serviceId, list)
    }

    const documentServices: ProjectTransferService[] = services.map(
        (service) => {
            const providerRedactions: Redaction[] = []
            const providerConfig =
                service.providerConfig === null
                    ? null
                    : (sanitizeForExport(
                          service.providerConfig,
                          `${service.name}.source.config`,
                          providerRedactions
                      ) as Record<string, unknown>)
            const builderRedactions: Redaction[] = []
            const builderConfig =
                service.builderConfig === null
                    ? null
                    : (sanitizeForExport(
                          service.builderConfig,
                          `${service.name}.builder.config`,
                          builderRedactions
                      ) as Record<string, unknown>)
            requiredSecrets.push(
                ...requiredFromRedactions(
                    [...providerRedactions, ...builderRedactions],
                    'service',
                    service.id
                )
            )

            const secretKeys = new Set(service.secretEnvironmentVariables ?? [])
            const values: Record<string, string> = {}
            for (const [key, value] of Object.entries(
                service.environmentVariables ?? {}
            )) {
                // A key named like a credential is treated as one even when the
                // row was never flagged secret: the export must not leak a
                // password because a form forgot the flag.
                if (CREDENTIAL_KEY.test(key)) secretKeys.add(key)
                if (secretKeys.has(key)) continue
                if (value === '') continue
                const redactions: Redaction[] = []
                const sanitized = sanitizeForExport(
                    value,
                    `${service.name}.environment.${key}`,
                    redactions
                )
                if (redactions.length > 0) {
                    requiredSecrets.push(
                        ...requiredFromRedactions(
                            redactions,
                            'service',
                            service.id
                        )
                    )
                }
                values[key] = typeof sanitized === 'string' ? sanitized : value
            }
            for (const key of secretKeys) {
                requiredSecrets.push({
                    resource: 'service',
                    resourceKey: service.id,
                    key,
                    value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                })
            }

            const runtimeRedactions: Redaction[] = []
            const metadata = sanitizeForExport(
                service.metadata,
                `${service.name}.metadata`,
                runtimeRedactions
            ) as Record<string, unknown> | null
            requiredSecrets.push(
                ...requiredFromRedactions(
                    runtimeRedactions,
                    'service',
                    service.id
                )
            )

            const builder = builderConfig ?? {}
            const typedVolumes = Array.isArray(builder.volumes)
                ? builder.volumes
                : []
            const legacyVolumeMounts: string[] = Array.isArray(
                builder.volumeMounts
            )
                ? builder.volumeMounts.filter(
                      (mount): mount is string => typeof mount === 'string'
                  )
                : []
            delete builder.volumes
            delete builder.volumeMounts

            const serviceDependencies = (
                dependenciesByService.get(service.id) ?? []
            ).map((dependency) => ({
                serviceKey: dependency.dependsOnServiceId,
                required: dependency.isRequired,
            }))
            const scheduleRows = schedulesByService.get(service.id) ?? []
            const schedules: ProjectTransferSchedule[] = scheduleRows.map(
                (schedule) => {
                    const scheduleRedactions: Redaction[] = []
                    const steps =
                        schedule.steps === null
                            ? null
                            : schedule.steps.map((step) => ({
                                  name: step.name,
                                  image: step.image ?? null,
                                  command: step.command ?? null,
                                  env:
                                      step.env === undefined ||
                                      step.env === null
                                          ? null
                                          : (sanitizeForExport(
                                                step.env,
                                                `${service.name}.schedule.${schedule.name}.step.env`,
                                                scheduleRedactions
                                            ) as Record<string, string>),
                                  timeoutSeconds: step.timeoutSeconds ?? null,
                              }))
                    requiredSecrets.push(
                        ...requiredFromRedactions(
                            scheduleRedactions,
                            'service',
                            service.id
                        )
                    )
                    return {
                        name: schedule.name,
                        enabled: schedule.enabled,
                        kind: schedule.scheduleKind,
                        expression: schedule.expression,
                        timezone: schedule.timezone,
                        overlap: schedule.overlap,
                        command: schedule.command,
                        steps,
                        retries: schedule.retries,
                        timeoutSeconds: schedule.timeoutSeconds,
                        ttlSeconds: schedule.ttlSeconds,
                    }
                }
            )

            const links = linksByService.get(service.id) ?? []
            const environments = [
                ...new Set(
                    links
                        .map((link) => environmentById.get(link.environmentId))
                        .filter(
                            (
                                environment
                            ): environment is NonNullable<typeof environment> =>
                                environment !== undefined
                        )
                        .map((environment) => environment.name)
                ),
            ]

            const domains: ProjectTransferService['domains'] = (
                domainsByService.get(service.id) ?? []
            ).map((mapping) => ({
                domain: mapping.domain,
                subdomain: mapping.subdomain,
                basePath: mapping.basePath,
                isPrimary: mapping.isPrimary,
                sslEnabled: mapping.sslEnabled,
                sslProvider:
                    mapping.sslProvider === 'custom' ||
                    mapping.sslProvider === 'none'
                        ? mapping.sslProvider
                        : 'letsencrypt',
            }))

            const runtime: ProjectTransferServiceRuntime = {
                port: service.port,
                processes:
                    service.processes as ProjectTransferServiceRuntime['processes'],
                portMappings:
                    service.portMappings as ProjectTransferServiceRuntime['portMappings'],
                sidecars:
                    service.sidecars as ProjectTransferServiceRuntime['sidecars'],
                configFiles:
                    service.configFiles as ProjectTransferServiceRuntime['configFiles'],
                replicas: service.replicas,
                restartPolicy:
                    service.restartPolicy as ProjectTransferServiceRuntime['restartPolicy'],
                // `storage` is refused by the service write path (no runner
                // enforces it); a document must not carry a field the importer
                // would then have to reject.
                resourceLimits: stripStorageLimit(
                    service.resourceLimits as Record<string, unknown> | null
                ),
                healthCheckPath: service.healthCheckPath,
                healthCheckInterval: service.healthCheckInterval,
                healthCheckTimeout: service.healthCheckTimeout,
                healthCheckRetries: service.healthCheckRetries,
                healthCheckMethod:
                    service.healthCheckMethod === 'HEAD' ||
                    service.healthCheckMethod === 'POST'
                        ? service.healthCheckMethod
                        : 'GET',
                healthCheckScheme:
                    service.healthCheckScheme === 'https' ? 'https' : 'http',
                healthCheckHost: service.healthCheckHost,
                healthCheckPort: service.healthCheckPort,
                healthCheckStartPeriod: service.healthCheckStartPeriod,
                healthCheckExpectedStatus: service.healthCheckExpectedStatus,
                healthCheckExpectedText: service.healthCheckExpectedText,
                healthCheckCommand: service.healthCheckCommand,
                deploymentRetention: service.deploymentRetention,
                // No consumer reads a stored traefik document; routes come
                // from custom domains. A round-tripped export must not
                // resurrect it either.
                traefikConfig: null,
                customDomains:
                    service.customDomains?.map((domain) =>
                        remapDomain(domain, input.domainSuffix)
                    ) ?? [],
                network:
                    service.network as ProjectTransferServiceRuntime['network'],
                implementsContract:
                    service.implementsContract as ProjectTransferServiceRuntime['implementsContract'],
                preview:
                    service.preview as ProjectTransferServiceRuntime['preview'],
                metadata,
                isActive: service.isActive,
            }

            return {
                key: service.id,
                groupKey:
                    service.groupId !== null && groupKeys.has(service.groupId)
                        ? service.groupId
                        : rootKey,
                parentKey:
                    service.parentId !== null &&
                    serviceKeys.has(service.parentId)
                        ? service.parentId
                        : null,
                name: service.name,
                description: service.description,
                type: service.type as ProjectTransferService['type'],
                source: {
                    providerId:
                        service.providerId as ProjectTransferService['source']['providerId'],
                    config: providerConfig,
                },
                builder: {
                    runnerId:
                        service.builderId as ProjectTransferService['builder']['runnerId'],
                    config: builder,
                },
                runtime,
                volumes: typedVolumes as ProjectTransferService['volumes'],
                legacyVolumeMounts,
                environment: {
                    values,
                    secrets: [...secretKeys].map((key) => ({
                        key,
                        value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                    })),
                    ...(service.environmentVariableScopes === null
                        ? {}
                        : {
                              scopes: service.environmentVariableScopes as ProjectTransferService['environment']['scopes'],
                          }),
                },
                domains: domains.map((domain) => ({
                    ...domain,
                    domain: remapDomain(domain.domain, input.domainSuffix),
                })),
                schedules,
                dependencies: serviceDependencies,
                environments,
            }
        }
    )

    // 3) Environments, with non-secret variables only.
    const documentEnvironments = snapshot.environments.map((environment) => {
        const variables = snapshot.environmentVariables.filter(
            (variable) => variable.environmentId === environment.id
        )
        const values: Record<string, string> = {}
        const secrets: {
            key: string
            value: typeof PROJECT_TRANSFER_SECRET_PLACEHOLDER
        }[] = []
        for (const variable of variables) {
            if (variable.isSecret || CREDENTIAL_KEY.test(variable.key)) {
                secrets.push({
                    key: variable.key,
                    value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                })
                requiredSecrets.push({
                    resource: 'environment',
                    resourceKey: environment.id,
                    key: variable.key,
                    value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                })
                continue
            }
            const variableRedactions: Redaction[] = []
            const sanitized = sanitizeForExport(
                variable.value,
                `${environment.name}.variables.${variable.key}`,
                variableRedactions
            )
            if (variableRedactions.length > 0) {
                requiredSecrets.push(
                    ...requiredFromRedactions(
                        variableRedactions,
                        'environment',
                        environment.id
                    )
                )
            }
            values[variable.key] =
                typeof sanitized === 'string' ? sanitized : variable.value
        }
        const environmentRedactions: Redaction[] = []
        const domainConfig = sanitizeForExport(
            environment.domainConfig,
            `${environment.name}.domainConfig`,
            environmentRedactions
        )
        const deploymentConfig = sanitizeForExport(
            environment.deploymentConfig,
            `${environment.name}.deploymentConfig`,
            environmentRedactions
        )
        requiredSecrets.push(
            ...requiredFromRedactions(
                environmentRedactions,
                'environment',
                environment.id
            )
        )
        return {
            key: environment.name,
            name: environment.name,
            kind: environment.kind,
            description: environment.description,
            rules:
                environment.rules === null || environment.rules === undefined
                    ? undefined
                    : (environment.rules as ProjectTransferDocument['environments'][number]['rules']),
            trigger:
                environment.trigger as ProjectTransferDocument['environments'][number]['trigger'],
            domainConfig: domainConfig as
                Record<string, unknown> | null | undefined,
            deploymentConfig: deploymentConfig as
                Record<string, unknown> | null | undefined,
            metadata: environment.metadata as
                Record<string, unknown> | null | undefined,
            requireApproval: environment.requireApproval,
            ...(Object.keys(values).length === 0 && secrets.length === 0
                ? {}
                : {
                      variables: {
                          values,
                          secrets,
                      },
                  }),
        }
    })

    // 4) Project domains, attached mappings per service.
    const projectDomains: ProjectTransferDomain[] = snapshot.projectDomains.map(
        (domain) => ({
            domain: remapDomain(domain.domain, input.domainSuffix),
            isPrimary: domain.isPrimary,
            allowedSubdomains: domain.allowedSubdomains,
            services: [],
        })
    )

    // 5) Deployment rules. The environment map is encrypted in the table, so
    // every key is treated as a secret name: no value crosses the boundary.
    const deploymentRules = snapshot.deploymentRules.map((rule) => {
        const ruleEnvironment: Record<string, string> = {}
        for (const key of ruleEnvironments(snapshot, rule)) {
            ruleEnvironment[key] = PROJECT_TRANSFER_SECRET_PLACEHOLDER
            requiredSecrets.push({
                resource: 'deployment-rule',
                resourceKey: rule.id,
                key,
                value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
            })
        }
        return {
            name: rule.name,
            description: rule.description,
            priority: rule.priority,
            isActive: rule.isActive,
            event: rule.event,
            branchPattern: rule.branchPattern,
            tagPattern: rule.tagPattern,
            pathConditions:
                rule.pathConditions === null
                    ? null
                    : {
                          include: rule.pathConditions.include ?? [],
                          exclude: rule.pathConditions.exclude ?? [],
                          requireAll: rule.pathConditions.requireAll ?? false,
                      },
            customCondition: rule.customCondition,
            action: rule.action,
            deploymentStrategy: rule.deploymentStrategy as
                | ProjectTransferDocument['deploymentRules'][number]['deploymentStrategy']
                | null,
            customStrategyScript: rule.customStrategyScript,
            bypassCache: rule.bypassCache,
            ...(Object.keys(ruleEnvironment).length === 0
                ? {}
                : {
                      environment: {
                          values: {},
                          secrets: Object.keys(ruleEnvironment).map((key) => ({
                              key,
                              value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                          })),
                      },
                  }),
        }
    })

    // 6) Project settings. `webhookSecret` is sealed; removing it is the one
    // project field whose absence must be reported, not silently dropped.
    const projectSettingRedactions: Redaction[] = []
    const projectSettings = sanitizeForExport(
        project.settings ?? {},
        'project.settings',
        projectSettingRedactions
    ) as Record<string, unknown>
    requiredSecrets.push(
        ...requiredFromRedactions(projectSettingRedactions, 'project', null)
    )
    if (
        isRecord(project.settings) &&
        project.settings.webhookSecret !== undefined
    ) {
        requiredSecrets.push({
            resource: 'project',
            resourceKey: null,
            key: 'settings.webhookSecret',
            value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
        })
    }

    const document = {
        schemaVersion:
            PROJECT_TRANSFER_SCHEMA_VERSION as ProjectTransferDocument['schemaVersion'],
        exportedAt: (input.exportedAt ?? new Date()).toISOString(),
        source: {
            projectId: project.id,
            projectName: project.name,
        },
        project: {
            name: project.name,
            description: project.description,
            baseDomain:
                project.baseDomain === null
                    ? null
                    : remapDomain(project.baseDomain, input.domainSuffix),
            network: sanitizeForExport(
                project.network,
                'project.network'
            ) as ProjectTransferDocument['project']['network'],
            settings: projectSettings,
        },
        groups: documentGroups.sort((a, b) => a.key.localeCompare(b.key)),
        environments: documentEnvironments,
        services: documentServices.sort((a, b) => a.key.localeCompare(b.key)),
        projectDomains,
        deploymentRules,
        requiredSecrets: dedupeRequiredSecrets(requiredSecrets),
    }

    return sealProjectTransferDocument(document)
}

/**
 * The deployment rule's environment keys.
 *
 * `github_deployment_rules` has no environment column today (the table carries
 * branch/tag/path conditions); the snapshot field is future-proof and empty
 * unless a repository reader supplies it. Keeping the helper here means adding
 * the column later changes one function, not the export walk.
 */
function ruleEnvironments(
    _snapshot: ProjectTransferSnapshot,
    _rule: TransferDeploymentRuleSnapshot
): string[] {
    return []
}

/** Append a suffix to the leftmost label: `api.example.com` → `api-copy.example.com`. */
export function remapDomain(
    domain: string,
    suffix: string | undefined
): string {
    if (suffix === undefined || suffix === '') return domain
    const labels = domain.split('.')
    const first = labels[0]
    if (first === undefined || first === '') return domain
    labels[0] = `${first}-${suffix}`
    return labels.join('.')
}

/** The JSON/YAML serialization and the download metadata for one document. */
export function serializeProjectTransferDocument(
    document: ProjectTransferDocument,
    format: ProjectTransferFormat
): {
    content: string
    contentType: 'application/json' | 'application/yaml'
    filename: string
    format: ProjectTransferFormat
} {
    const slug = slugify(document.project.name)
    return format === 'yaml'
        ? {
              content: stringifyYaml(document, { lineWidth: 0 }),
              contentType: 'application/yaml',
              filename: `${slug}.project.yaml`,
              format,
          }
        : {
              content: `${JSON.stringify(document, null, 2)}\n`,
              contentType: 'application/json',
              filename: `${slug}.project.json`,
              format,
          }
}

/** Parse JSON or YAML, then validate the version, checksum and references. */
export function parseProjectTransferContent(
    content: string
): ProjectTransferDocument {
    if (Buffer.byteLength(content, 'utf8') > PROJECT_TRANSFER_LIMITS.maxBytes) {
        throw new ProjectInvalid({
            reason: `The document exceeds ${String(PROJECT_TRANSFER_LIMITS.maxBytes)} bytes.`,
        })
    }

    let raw: unknown
    try {
        raw = JSON.parse(content) as unknown
    } catch {
        try {
            raw = parseYaml(content) as unknown
        } catch (error) {
            throw new ProjectInvalid({
                reason: `The document is neither valid JSON nor valid YAML: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            })
        }
    }

    if (!isRecord(raw)) {
        throw new ProjectInvalid({
            reason: 'The document must be an object.',
        })
    }
    if (raw.schemaVersion !== PROJECT_TRANSFER_SCHEMA_VERSION) {
        throw new ProjectInvalid({
            reason: `Unsupported document version '${String(raw.schemaVersion)}'. This build reads '${PROJECT_TRANSFER_SCHEMA_VERSION}'.`,
        })
    }
    if (!verifyProjectTransferChecksum(raw)) {
        throw new ProjectInvalid({
            reason: 'The document checksum does not match its contents. It was edited or truncated after export.',
        })
    }

    const parsed = projectTransferDocumentSchema.safeParse(raw)
    if (!parsed.success) {
        const issues = parsed.error.issues
            .slice(0, 8)
            .map((issue) => {
                const path = issue.path
                    .map((segment) => String(segment))
                    .join('.')
                return path.length > 0
                    ? `${path}: ${issue.message}`
                    : issue.message
            })
            .join('; ')
        throw new ProjectInvalid({
            reason: `The document is not a valid project export: ${issues}`,
        })
    }

    validateReferences(parsed.data)
    return parsed.data
}

function validateReferences(document: ProjectTransferDocument): void {
    const groupKeys = new Set<string>()
    for (const group of document.groups) {
        if (groupKeys.has(group.key)) {
            throw new ProjectInvalid({
                reason: `Duplicate group key '${group.key}'.`,
            })
        }
        groupKeys.add(group.key)
    }
    const roots = document.groups.filter((group) => group.projectRoot)
    if (roots.length > 1) {
        throw new ProjectInvalid({
            reason: 'The document declares more than one project root group.',
        })
    }
    for (const group of document.groups) {
        if (group.parentKey !== null && !groupKeys.has(group.parentKey)) {
            throw new ProjectInvalid({
                reason: `Group '${group.name}' names a parent that is not in the document.`,
            })
        }
    }
    assertNoCycle(
        document.groups.map((group) => ({
            key: group.key,
            parent: group.parentKey,
        })),
        'group'
    )

    const environments = new Set<string>()
    for (const environment of document.environments) {
        if (environments.has(environment.key)) {
            throw new ProjectInvalid({
                reason: `Duplicate environment '${environment.name}'.`,
            })
        }
        environments.add(environment.key)
    }

    const serviceKeys = new Set<string>()
    for (const service of document.services) {
        if (serviceKeys.has(service.key)) {
            throw new ProjectInvalid({
                reason: `Duplicate service key '${service.key}'.`,
            })
        }
        serviceKeys.add(service.key)
    }
    for (const service of document.services) {
        if (service.groupKey !== null && !groupKeys.has(service.groupKey)) {
            throw new ProjectInvalid({
                reason: `Service '${service.name}' names a group that is not in the document.`,
            })
        }
        if (service.parentKey !== null && !serviceKeys.has(service.parentKey)) {
            throw new ProjectInvalid({
                reason: `Service '${service.name}' names a parent service that is not in the document.`,
            })
        }
        const scheduleNames = new Set<string>()
        for (const schedule of service.schedules) {
            if (scheduleNames.has(schedule.name)) {
                throw new ProjectInvalid({
                    reason: `Service '${service.name}' declares the schedule '${schedule.name}' twice.`,
                })
            }
            scheduleNames.add(schedule.name)
        }
        for (const dependency of service.dependencies) {
            if (!serviceKeys.has(dependency.serviceKey)) {
                throw new ProjectInvalid({
                    reason: `Service '${service.name}' depends on a service that is not in the document.`,
                })
            }
        }
        for (const environment of service.environments) {
            if (!environments.has(environment)) {
                throw new ProjectInvalid({
                    reason: `Service '${service.name}' names the environment '${environment}', which the document does not declare.`,
                })
            }
        }
    }
    assertNoCycle(
        document.services.map((service) => ({
            key: service.key,
            parent: service.parentKey,
        })),
        'service'
    )

    const domains = new Set<string>()
    for (const domain of document.projectDomains) {
        if (domains.has(domain.domain)) {
            throw new ProjectInvalid({
                reason: `Duplicate project domain '${domain.domain}'.`,
            })
        }
        domains.add(domain.domain)
    }
}

function assertNoCycle(
    rows: readonly { key: string; parent: string | null }[],
    noun: string
): void {
    const byKey = new Map(rows.map((row) => [row.key, row]))
    for (const row of rows) {
        const seen = new Set<string>()
        let current: { key: string; parent: string | null } | undefined = row
        while (current !== undefined && current.parent !== null) {
            if (seen.has(current.key)) {
                throw new ProjectInvalid({
                    reason: `The document contains a ${noun} cycle.`,
                })
            }
            seen.add(current.key)
            current = byKey.get(current.parent)
        }
    }
}

export const projectTransferContentFormatSchema = projectTransferFormatSchema

/** Re-exported so a caller does not need the schema package for a type guard. */
export function isProjectTransferDocument(
    value: unknown
): value is ProjectTransferDocument {
    return projectTransferDocumentSchema.safeParse(value).success
}
