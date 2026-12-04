import type { ConfigGroup, ConfigService, DeployerConfig } from './schema'

/** A service variable as the BFF reports it. Secret values are always null. */
export type CurrentEnvironmentVariable = {
    readonly id: string
    readonly key: string
    readonly value: string | null
    readonly isSecret: boolean
    readonly hasValue: boolean
}

/**
 * The CURRENT state shape plan consumes. It mirrors the fields the schema
 * manages, so a diff never needs to know a BFF view type. The CLI adapter fills
 * it from `projects.get`, `groups.tree`, `services.get` and `services.variables`.
 */
export type CurrentService = {
    readonly id: string
    readonly name: string
    readonly groupId?: string
    readonly groupName?: string
    readonly description?: string | null
    readonly kind?: string
    readonly source?: ConfigService['source']
    readonly builder?: string
    readonly port?: number | null
    readonly replicas?: number
    readonly resources?: ConfigService['resources']
    readonly healthCheck?: ConfigService['healthCheck']
    readonly strategy?: ConfigService['strategy']
    readonly autoSleep?: ConfigService['autoSleep']
    readonly autoscaling?: ConfigService['autoscaling']
    readonly securityScan?: ConfigService['securityScan']
    /** The selected environment's SERVICE variables only (`serviceId` set). */
    readonly environmentVariables?: readonly CurrentEnvironmentVariable[]
}

export type CurrentGroup = {
    readonly id: string
    readonly name: string
    readonly parentId: string | null
    readonly description: string | null
    readonly projectId?: string | null
    readonly reserved?: boolean
}

export type CurrentProject = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    /** The implicit group the platform owns for this project. */
    readonly rootGroupId?: string | null
    readonly groups: readonly CurrentGroup[]
    readonly services: readonly CurrentService[]
}

export type CurrentConfig = {
    readonly projects: readonly CurrentProject[]
    /** The environment whose service variables were read, for display only. */
    readonly environment?: string
}

export type PlanEntity =
    'project' | 'group' | 'service' | 'environment-variable'

export type PlanAction = 'create' | 'update' | 'no-op' | 'delete-candidate'

export type PlanField = {
    /** Path inside the entity, e.g. `resources.memory` or `environmentVariables.API_KEY`. */
    readonly path: string
    readonly from: unknown
    readonly to: unknown
    /** The value is a credential; `from`/`to` are placeholders, never values. */
    readonly secret?: true
}

export type PlanEntry = {
    readonly entity: PlanEntity
    readonly action: PlanAction
    /** Indexed path from the file, e.g. `projects[0].groups[1].services[0]`. */
    readonly path: string
    readonly name: string
    readonly project: string
    readonly group?: string
    readonly fields: readonly PlanField[]
    /** Reasons apply refuses before its first write. Empty for an executable entry. */
    readonly blocked: readonly string[]
}

export type PlanSummary = {
    readonly create: number
    readonly update: number
    readonly noOp: number
    readonly deleteCandidate: number
    readonly blocked: number
}

export type ConfigPlan = {
    readonly apiVersion: 'deployer/v1'
    readonly kind: 'DeployerConfig'
    readonly metadataName: string
    readonly environment: string | null
    readonly entries: readonly PlanEntry[]
    readonly summary: PlanSummary
}

type FieldMap = Map<string, unknown>

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    )
}

function flattenInto(prefix: string, value: unknown, out: FieldMap): void {
    if (value === undefined) return
    if (isPlainObject(value)) {
        for (const [key, child] of Object.entries(value)) {
            flattenInto(prefix === '' ? key : `${prefix}.${key}`, child, out)
        }
        return
    }
    if (prefix !== '') out.set(prefix, value)
}

function flatten(value: unknown): FieldMap {
    const out: FieldMap = new Map()
    flattenInto('', value, out)
    return out
}

function sameValue(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (
        typeof left === 'object' &&
        left !== null &&
        typeof right === 'object' &&
        right !== null
    ) {
        return JSON.stringify(left) === JSON.stringify(right)
    }
    return false
}

function entityFields(
    value: Record<string, unknown>
): Readonly<Record<string, unknown>> {
    return value
}

function diffFields(
    desired: Readonly<Record<string, unknown>>,
    current: Readonly<Record<string, unknown>>
): PlanField[] {
    const desiredFields = flatten(desired)
    const currentFields = flatten(current)
    const changes: PlanField[] = []
    for (const [path, to] of desiredFields) {
        const from = currentFields.has(path) ? currentFields.get(path) : null
        if (sameValue(from, to)) continue
        changes.push({ path, from: from ?? null, to })
    }
    return changes.sort((left, right) => left.path.localeCompare(right.path))
}

function createFields(desired: Readonly<Record<string, unknown>>): PlanField[] {
    const fields: PlanField[] = []
    for (const [path, to] of flatten(desired)) {
        fields.push({ path, from: null, to })
    }
    return fields.sort((left, right) => left.path.localeCompare(right.path))
}

function projectFields(
    project: DeployerConfig['projects'][number]
): Record<string, unknown> {
    return entityFields({
        ...(project.description === undefined
            ? {}
            : { description: project.description }),
    })
}

function groupFields(group: ConfigGroup): Record<string, unknown> {
    return entityFields({
        parent: group.parent ?? null,
        ...(group.description === undefined
            ? {}
            : { description: group.description }),
    })
}

function serviceFields(service: ConfigService, groupName: string) {
    return entityFields({
        group: groupName,
        ...(service.description === undefined
            ? {}
            : { description: service.description }),
        kind: service.kind,
        source: service.source,
        ...(service.builder === undefined ? {} : { builder: service.builder }),
        ...(service.port === undefined ? {} : { port: service.port }),
        ...(service.replicas === undefined
            ? {}
            : { replicas: service.replicas }),
        ...(service.resources === undefined
            ? {}
            : { resources: service.resources }),
        ...(service.healthCheck === undefined
            ? {}
            : { healthCheck: service.healthCheck }),
        ...(service.strategy === undefined
            ? {}
            : { strategy: service.strategy }),
        ...(service.autoSleep === undefined
            ? {}
            : { autoSleep: service.autoSleep }),
        ...(service.autoscaling === undefined
            ? {}
            : { autoscaling: service.autoscaling }),
        ...(service.securityScan === undefined
            ? {}
            : { securityScan: service.securityScan }),
    })
}

function currentServiceFields(
    service: CurrentService
): Record<string, unknown> {
    return entityFields({
        ...(service.groupName === undefined
            ? {}
            : { group: service.groupName }),
        ...(service.description === undefined
            ? {}
            : { description: service.description }),
        ...(service.kind === undefined ? {} : { kind: service.kind }),
        ...(service.source === undefined ? {} : { source: service.source }),
        ...(service.builder === undefined ? {} : { builder: service.builder }),
        ...(service.port === undefined ? {} : { port: service.port }),
        ...(service.replicas === undefined
            ? {}
            : { replicas: service.replicas }),
        ...(service.resources === undefined
            ? {}
            : { resources: service.resources }),
        ...(service.healthCheck === undefined
            ? {}
            : { healthCheck: service.healthCheck }),
        ...(service.strategy === undefined
            ? {}
            : { strategy: service.strategy }),
        ...(service.autoSleep === undefined
            ? {}
            : { autoSleep: service.autoSleep }),
        ...(service.autoscaling === undefined
            ? {}
            : { autoscaling: service.autoscaling }),
        ...(service.securityScan === undefined
            ? {}
            : { securityScan: service.securityScan }),
    })
}

function blockedServiceFields(changes: readonly PlanField[]): string[] {
    const blocked: string[] = []
    if (changes.some((change) => change.path === 'kind')) {
        blocked.push(
            'kind: the BFF service update input has no kind/type field; create the service again to change it'
        )
    }
    if (changes.some((change) => change.path.startsWith('source.'))) {
        blocked.push(
            'source: changing a service source is not exposed by the BFF service update input'
        )
    }
    return blocked
}

function variableField(
    key: string,
    from: unknown,
    to: unknown,
    secret: boolean
): PlanField {
    return {
        path: `environmentVariables.${key}`,
        from: secret ? (from === null ? null : '(redacted)') : from,
        to: secret ? '(redacted)' : to,
        ...(secret ? { secret: true as const } : {}),
    }
}

function appendVariablePlan(
    entries: PlanEntry[],
    service: ConfigService,
    current: CurrentService | undefined,
    path: string,
    projectName: string,
    groupName: string
): void {
    if (service.environmentVariables === undefined) return
    const currentByName = new Map(
        (current?.environmentVariables ?? []).map((variable) => [
            variable.key,
            variable,
        ])
    )
    const desiredKeys = new Set<string>()
    for (const variable of service.environmentVariables) {
        desiredKeys.add(variable.key)
        const fieldPath = `${path}.environmentVariables.${variable.key}`
        const existing = currentByName.get(variable.key)
        if (existing === undefined) {
            entries.push({
                entity: 'environment-variable',
                action: 'create',
                path: fieldPath,
                name: variable.key,
                project: projectName,
                group: groupName,
                fields: [
                    variableField(
                        variable.key,
                        null,
                        variable.value,
                        variable.secret
                    ),
                ],
                blocked: [],
            })
            continue
        }
        const secretChanged = existing.isSecret !== variable.secret
        const valueChanged =
            !variable.secret &&
            !existing.isSecret &&
            existing.value !== variable.value
        // A secret's stored value is write-only. When both sides are secret we
        // cannot compare values, so an unchanged declaration is a no-op.
        const changed = secretChanged || valueChanged
        entries.push({
            entity: 'environment-variable',
            action: changed ? 'update' : 'no-op',
            path: fieldPath,
            name: variable.key,
            project: projectName,
            group: groupName,
            fields: changed
                ? [
                      variableField(
                          variable.key,
                          existing.isSecret ? '(redacted)' : existing.value,
                          variable.value,
                          variable.secret
                      ),
                  ]
                : [],
            blocked: [],
        })
    }
    for (const existing of current?.environmentVariables ?? []) {
        if (desiredKeys.has(existing.key)) continue
        entries.push({
            entity: 'environment-variable',
            action: 'delete-candidate',
            path: `${path}.environmentVariables.${existing.key}`,
            name: existing.key,
            project: projectName,
            group: groupName,
            fields: [],
            blocked: [],
        })
    }
}

function entry(
    entity: PlanEntity,
    action: PlanAction,
    path: string,
    name: string,
    project: string,
    fields: readonly PlanField[],
    options: { group?: string; blocked?: readonly string[] } = {}
): PlanEntry {
    return {
        entity,
        action,
        path,
        name,
        project,
        ...(options.group === undefined ? {} : { group: options.group }),
        fields,
        blocked: options.blocked ?? [],
    }
}

/**
 * Pure diff. `desired` is a validated, normalized file; `current` is the
 * platform state the CLI adapter read. No effect, no clock, no randomness.
 *
 * Delete candidates are limited to entities INSIDE a project the file names;
 * unrelated projects are never reported or touched. Apply never deletes.
 */
export function planConfig(
    desired: DeployerConfig,
    current: CurrentConfig
): ConfigPlan {
    const projects = new Map(
        current.projects.map((project) => [project.name, project])
    )
    const projectEntries: PlanEntry[] = []
    const groupEntries: PlanEntry[] = []
    const serviceEntries: PlanEntry[] = []
    const variableEntries: PlanEntry[] = []
    const deleteEntries: PlanEntry[] = []

    for (const [projectIndex, project] of desired.projects.entries()) {
        const projectPath = `projects[${String(projectIndex)}]`
        const currentProject = projects.get(project.name)
        if (currentProject === undefined) {
            projectEntries.push(
                entry(
                    'project',
                    'create',
                    projectPath,
                    project.name,
                    project.name,
                    createFields(projectFields(project))
                )
            )
        } else {
            const fields = diffFields(
                projectFields(project),
                entityFields({
                    description: currentProject.description,
                })
            )
            const blocked =
                fields.length === 0
                    ? []
                    : [
                          'description: the BFF exposes no project update procedure; delete/recreate is not performed',
                      ]
            projectEntries.push(
                entry(
                    'project',
                    fields.length === 0 ? 'no-op' : 'update',
                    projectPath,
                    project.name,
                    project.name,
                    fields,
                    { blocked }
                )
            )
        }

        const currentByName = new Map(
            (currentProject?.groups ?? [])
                .filter((group) => group.id !== currentProject?.rootGroupId)
                .map((group) => [group.name, group])
        )
        const desiredGroupNames = new Set(project.groups.map((g) => g.name))
        const groupNameById = new Map(
            (currentProject?.groups ?? []).map((group) => [
                group.id,
                group.name,
            ])
        )
        for (const [groupIndex, group] of project.groups.entries()) {
            const path = `${projectPath}.groups[${String(groupIndex)}]`
            const currentGroup = currentByName.get(group.name)
            const desiredFields = groupFields(group)
            if (currentGroup === undefined) {
                groupEntries.push(
                    entry(
                        'group',
                        'create',
                        path,
                        group.name,
                        project.name,
                        createFields(desiredFields)
                    )
                )
                continue
            }
            const currentParentName =
                currentGroup.parentId === currentProject?.rootGroupId
                    ? null
                    : (groupNameById.get(currentGroup.parentId ?? '') ?? null)
            const fields = diffFields(desiredFields, {
                parent: currentParentName,
                ...(currentGroup.description === null
                    ? {}
                    : { description: currentGroup.description }),
            })
            groupEntries.push(
                entry(
                    'group',
                    fields.length === 0 ? 'no-op' : 'update',
                    path,
                    group.name,
                    project.name,
                    fields
                )
            )
        }

        for (const [groupIndex, group] of project.groups.entries()) {
            for (const [serviceIndex, service] of group.services.entries()) {
                const path = `${projectPath}.groups[${String(groupIndex)}].services[${String(serviceIndex)}]`
                const currentService = currentProject?.services.find(
                    (candidate) => candidate.name === service.name
                )
                if (currentService === undefined) {
                    serviceEntries.push(
                        entry(
                            'service',
                            'create',
                            path,
                            service.name,
                            project.name,
                            createFields(serviceFields(service, group.name)),
                            { group: group.name }
                        )
                    )
                } else {
                    const fields = diffFields(
                        serviceFields(service, group.name),
                        currentServiceFields(currentService)
                    )
                    const blocked = blockedServiceFields(fields)
                    serviceEntries.push(
                        entry(
                            'service',
                            fields.length === 0 ? 'no-op' : 'update',
                            path,
                            service.name,
                            project.name,
                            fields,
                            { group: group.name, blocked }
                        )
                    )
                }
                appendVariablePlan(
                    variableEntries,
                    service,
                    currentService,
                    path,
                    project.name,
                    group.name
                )
            }
        }

        if (currentProject !== undefined) {
            for (const group of currentProject.groups) {
                if (group.id === currentProject.rootGroupId) continue
                if (group.reserved === true) continue
                if (desiredGroupNames.has(group.name)) continue
                deleteEntries.push(
                    entry(
                        'group',
                        'delete-candidate',
                        `${projectPath}.groups.${group.name}`,
                        group.name,
                        project.name,
                        []
                    )
                )
            }
            const desiredServiceNames = new Set(
                project.groups.flatMap((group) =>
                    group.services.map((service) => service.name)
                )
            )
            for (const service of currentProject.services) {
                if (desiredServiceNames.has(service.name)) continue
                const group = currentProject.groups.find(
                    (candidate) => candidate.id === service.groupId
                )
                deleteEntries.push(
                    entry(
                        'service',
                        'delete-candidate',
                        group === undefined
                            ? `${projectPath}.services.${service.name}`
                            : `${projectPath}.groups.${group.name}.services.${service.name}`,
                        service.name,
                        project.name,
                        []
                    )
                )
            }
        }
    }

    const entries = [
        ...projectEntries,
        ...groupEntries,
        ...serviceEntries,
        ...variableEntries,
        ...deleteEntries,
    ]
    const summary: PlanSummary = {
        create: entries.filter((item) => item.action === 'create').length,
        update: entries.filter((item) => item.action === 'update').length,
        noOp: entries.filter((item) => item.action === 'no-op').length,
        deleteCandidate: entries.filter(
            (item) => item.action === 'delete-candidate'
        ).length,
        blocked: entries.filter((item) => item.blocked.length > 0).length,
    }

    return {
        apiVersion: desired.apiVersion,
        kind: desired.kind,
        metadataName: desired.metadata.name,
        environment: current.environment ?? null,
        entries,
        summary,
    }
}

export function planEntryFor(
    plan: ConfigPlan,
    path: string
): PlanEntry | undefined {
    return plan.entries.find((candidate) => candidate.path === path)
}
