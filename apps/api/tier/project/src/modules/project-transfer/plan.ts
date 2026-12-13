import type {
    ProjectTransferConflictPolicy,
    ProjectTransferDocument,
} from '@deployer/project-contracts/modules/project-transfer/index'

import { ProjectConflict } from '../project/domain/project/project.errors'

import { sealProjectTransferDocument } from './document'

/**
 * The import plan: what each document resource becomes in the target, decided
 * from the names that already exist there and the operator's conflict policy.
 *
 * Kept pure and separate from the writes so the preview and the real import
 * answer the same question with the same code. The service then executes the
 * plan; a name chosen here is the name it inserts.
 */

export type PlannedAction = 'create' | 'reuse' | 'rename' | 'skip' | 'fail'

export type PlannedName = {
    action: PlannedAction
    /** The name/slug to write, after a rename. */
    name: string
    slug: string
    /** Which suffix produced a rename; null for every other action. */
    suffix: number | null
}

export type ImportPlan = {
    groups: Map<string, PlannedName>
    environments: Map<string, PlannedName>
    services: Map<string, PlannedName>
    schedules: Map<string, PlannedName>
    domains: Map<string, PlannedName>
}

function slugOf(value: string): string {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 120) || 'resource'
    )
}

/** `api`, `api-2`, `api-3` — a suffix the caller can see and predict. */
function uniqueName(
    base: string,
    taken: ReadonlySet<string>
): { name: string; suffix: number } {
    if (!taken.has(base)) return { name: base, suffix: 0 }
    let index = 2
    while (taken.has(`${base}-${String(index)}`)) index += 1
    return { name: `${base}-${String(index)}`, suffix: index }
}

/**
 * Decide one name. `reuse` is for a container-like resource the target already
 * has (a group or an environment); `skip` is for a leaf the import must not
 * duplicate.
 */
export function decideName(input: {
    desired: string
    taken: ReadonlySet<string>
    policy: ProjectTransferConflictPolicy
    /** Reuse the existing row instead of creating a new one. */
    reusable?: boolean
}): PlannedName {
    const slug = slugOf(input.desired)
    if (!input.taken.has(input.desired) && !input.taken.has(slug)) {
        return { action: 'create', name: input.desired, slug, suffix: null }
    }
    if (input.policy === 'fail') {
        return { action: 'fail', name: input.desired, slug, suffix: null }
    }
    if (input.policy === 'skip') {
        return {
            action: input.reusable === true ? 'reuse' : 'skip',
            name: input.desired,
            slug,
            suffix: null,
        }
    }
    const renamed = uniqueName(input.desired, input.taken)
    return {
        action: 'rename',
        name: renamed.name,
        slug: slugOf(renamed.name),
        suffix: renamed.suffix,
    }
}

/** The name sets a target already owns, grouped by the parent they live under. */
export type ExistingTargetNames = {
    /** target parent group id (or `'project-root'`) → child group slugs. */
    groupSlugsByParent: ReadonlyMap<string, ReadonlySet<string>>
    serviceNames: ReadonlySet<string>
    /** Existing schedule names by service NAME (a service name is unique). */
    scheduleNamesByService: ReadonlyMap<string, ReadonlySet<string>>
    domainNames: ReadonlySet<string>
    /** Existing environment names. */
    environmentNames: ReadonlySet<string>
}

/** Parents before children. Rows whose parent is absent are kept, after their peers. */
export function orderGroups(
    document: ProjectTransferDocument
): ProjectTransferDocument['groups'] {
    const byKey = new Map(document.groups.map((group) => [group.key, group]))
    const ordered: ProjectTransferDocument['groups'] = []
    const visiting = new Set<string>()
    const visit = (key: string): void => {
        if (visiting.has(key)) return
        const group = byKey.get(key)
        if (group === undefined) return
        visiting.add(key)
        if (group.parentKey !== null) visit(group.parentKey)
        ordered.push(group)
    }
    for (const group of document.groups) visit(group.key)
    return ordered
}

/** Parents before children. */
export function orderServices(
    document: ProjectTransferDocument
): ProjectTransferDocument['services'] {
    const byKey = new Map(
        document.services.map((service) => [service.key, service])
    )
    const ordered: ProjectTransferDocument['services'] = []
    const visiting = new Set<string>()
    const visit = (key: string): void => {
        if (visiting.has(key)) return
        const service = byKey.get(key)
        if (service === undefined) return
        visiting.add(key)
        if (service.parentKey !== null) visit(service.parentKey)
        ordered.push(service)
    }
    for (const service of document.services) visit(service.key)
    return ordered
}

/**
 * Plan every name. The result is ordered by the document and maps source keys
 * to the target name; the executor resolves parent ids as it walks.
 *
 * `groupSuffixes` is tracked per target parent so two renamed siblings do not
 * both become `api-2`.
 */
export function planImport(input: {
    document: ProjectTransferDocument
    existing: ExistingTargetNames
    policy: ProjectTransferConflictPolicy
    /** Preview: keep a conflict as a decision instead of refusing the whole plan. */
    allowFail?: boolean
}): ImportPlan {
    const { document, existing, policy } = input
    const groups = new Map<string, PlannedName>()
    const services = new Map<string, PlannedName>()
    const schedules = new Map<string, PlannedName>()
    const domains = new Map<string, PlannedName>()
    const environments = new Map<string, PlannedName>()

    // Environments: reuse by name. A new project is seeded with the four
    // built-ins, so failing on `production` would make every clone impossible.
    for (const environment of document.environments) {
        environments.set(
            environment.key,
            existing.environmentNames.has(environment.name)
                ? {
                      action: 'reuse',
                      name: environment.name,
                      slug: slugOf(environment.name),
                      suffix: null,
                  }
                : {
                      action: 'create',
                      name: environment.name,
                      slug: slugOf(environment.name),
                      suffix: null,
                  }
        )
    }

    // Groups: root first (by walking parents), then children. The root maps onto
    // the target's project group; it is never created here.
    const plannedSlugs = new Map<string, Set<string>>()
    const orderedGroups = orderGroups(document)
    const root = document.groups.find((group) => group.projectRoot)
    const targetRootKey = 'project-root'
    plannedSlugs.set(
        targetRootKey,
        new Set(existing.groupSlugsByParent.get(targetRootKey) ?? [])
    )

    for (const group of orderedGroups) {
        if (group.projectRoot) {
            groups.set(group.key, {
                action: 'reuse',
                name: group.name,
                slug: group.slug,
                suffix: null,
            })
            continue
        }
        const parentKey = group.parentKey ?? root?.key ?? null
        const plannedParent =
            parentKey === null
                ? targetRootKey
                : parentKey === root?.key
                  ? targetRootKey
                  : parentKey
        const taken =
            plannedSlugs.get(plannedParent) ??
            new Set(existing.groupSlugsByParent.get(plannedParent) ?? [])
        // Group names are displayed; two same-named groups under different
        // parents are legal, so the conflict key is the slug under one parent.
        const desired = group.slug
        const decision = decideName({
            desired,
            taken,
            policy,
            reusable: true,
        })
        if (decision.action === 'fail' && input.allowFail !== true) {
            throw new ProjectConflict({
                reason: `A group named '${group.name}' already exists in the target. Choose skip or rename, or import into an empty project.`,
            })
        }
        groups.set(group.key, { ...decision, name: group.name })
        if (decision.action === 'create' || decision.action === 'rename') {
            taken.add(decision.slug)
            plannedSlugs.set(plannedParent, taken)
        }
    }

    // Services: topological by parent so a rename is visible to no one else
    // (service names are independent), but insertion order stays parent-first.
    const orderedServices = orderServices(document)

    const takenServiceNames = new Set(existing.serviceNames)
    for (const service of orderedServices) {
        const decision = decideName({
            desired: service.name,
            taken: takenServiceNames,
            policy,
            reusable: false,
        })
        if (decision.action === 'fail' && input.allowFail !== true) {
            throw new ProjectConflict({
                reason: `A service named '${service.name}' already exists in the target. Choose skip or rename, or import into an empty project.`,
            })
        }
        services.set(service.key, decision)
        if (decision.action !== 'skip' && decision.action !== 'fail') {
            takenServiceNames.add(decision.name)
        }

        const scheduleTaken = new Set(
            existing.scheduleNamesByService.get(service.name) ?? []
        )
        for (const schedule of service.schedules) {
            const scheduleDecision = decideName({
                desired: schedule.name,
                taken: scheduleTaken,
                policy,
                reusable: false,
            })
            if (
                scheduleDecision.action === 'fail' &&
                input.allowFail !== true
            ) {
                throw new ProjectConflict({
                    reason: `Service '${service.name}' already has a schedule named '${schedule.name}'. Choose skip or rename.`,
                })
            }
            schedules.set(`${service.key}.${schedule.name}`, scheduleDecision)
            if (
                scheduleDecision.action !== 'skip' &&
                scheduleDecision.action !== 'fail'
            ) {
                scheduleTaken.add(scheduleDecision.name)
            }
        }
    }

    // Domains: unique per project. A rename would invent a DNS name the operator
    // did not ask for, so a conflict is skipped (and reported) under every
    // policy except fail.
    for (const domain of document.projectDomains) {
        if (existing.domainNames.has(domain.domain)) {
            domains.set(domain.domain, {
                action: policy === 'fail' ? 'fail' : 'skip',
                name: domain.domain,
                slug: slugOf(domain.domain),
                suffix: null,
            })
        } else {
            domains.set(domain.domain, {
                action: 'create',
                name: domain.domain,
                slug: slugOf(domain.domain),
                suffix: null,
            })
        }
    }

    return { groups, environments, services, schedules, domains }
}

/** The document projected to the selected roots plus their descendants and groups. */
export function selectServices(
    document: ProjectTransferDocument,
    selection: {
        serviceIds?: readonly string[]
        serviceNames?: readonly string[]
    }
): ProjectTransferDocument {
    const idSet =
        selection.serviceIds === undefined
            ? undefined
            : new Set(selection.serviceIds)
    const nameSet =
        selection.serviceNames === undefined
            ? undefined
            : new Set(selection.serviceNames)
    if (idSet === undefined && nameSet === undefined) return document

    const selected = new Set<string>()
    for (const service of document.services) {
        if (
            (idSet === undefined || idSet.has(service.key)) &&
            (nameSet === undefined || nameSet.has(service.name))
        ) {
            selected.add(service.key)
        }
    }
    let grew = true
    while (grew) {
        grew = false
        for (const service of document.services) {
            if (
                !selected.has(service.key) &&
                service.parentKey !== null &&
                selected.has(service.parentKey)
            ) {
                selected.add(service.key)
                grew = true
            }
        }
    }
    const services = document.services.filter((service) =>
        selected.has(service.key)
    )
    const groupKeys = new Set(
        services.flatMap((service) =>
            service.groupKey === null ? [] : [service.groupKey]
        )
    )
    const groupsToKeep = new Set<string>()
    const groupByKey = new Map(
        document.groups.map((group) => [group.key, group])
    )
    for (const key of groupKeys) {
        let current: string | null = key
        while (current !== null && !groupsToKeep.has(current)) {
            groupsToKeep.add(current)
            current = groupByKey.get(current)?.parentKey ?? null
        }
    }
    // The project root is always part of the document.
    const root = document.groups.find((group) => group.projectRoot)
    if (root !== undefined) groupsToKeep.add(root.key)

    return sealProjectTransferDocument({
        ...document,
        groups: document.groups.filter((group) => groupsToKeep.has(group.key)),
        services: services.map((service) => ({
            ...service,
            dependencies: service.dependencies.filter((dependency) =>
                selected.has(dependency.serviceKey)
            ),
        })),
        requiredSecrets: document.requiredSecrets.filter((secret) => {
            if (secret.resource === 'service') {
                return (
                    secret.resourceKey === null ||
                    selected.has(secret.resourceKey)
                )
            }
            if (secret.resource === 'group') {
                return (
                    secret.resourceKey === null ||
                    groupsToKeep.has(secret.resourceKey)
                )
            }
            return true
        }),
    })
}
