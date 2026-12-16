import type { GroupApplyView, GroupTreeView } from '@deployer/bff-contracts'

import { treeId } from './state'
import { EMPTY_TREE, ROOT_ID, type TreeState } from './types'

/**
 * The wire carries narrowings (`allows`) apart from setting values, so a group can narrow a key it
 * does not set. In `TreeState` an `allow` lives on a `SettingEntry`; a narrowing with no value beside
 * it is an ALLOW-ONLY entry whose value is `null` (the same convention as `setAllow`, so
 * `hasValue` skips it in resolution; a placeholder like `[]` would be read as a real value).
 * `toApply` writes no setting row for such an entry, only the `allow` row, under the entry's id.
 * Once the person gives it a value (`setSetting` fills the same entry) it is written as a setting too.
 */
const isAllowOnly = (entry: { value: unknown }): boolean =>
    entry.value === null || entry.value === undefined

/**
 * Services that exist only in this browser (a draft saved in a group with no project behind it, which
 * has no row to store). The API knows nothing of them, so `toApply` leaves them out and a read puts
 * them back, as long as the group they sit in still exists.
 */
function localOnly(
    state: TreeState,
    view: GroupTreeView
): {
    services: TreeState['services']
    serviceEnvironments: TreeState['serviceEnvironments']
} {
    const known = new Set(view.services.map((service) => service.id))
    const groupIds = new Set(view.groups.map((group) => group.id))
    const services = state.services.filter(
        (service) =>
            service.projectId === null &&
            !known.has(service.id) &&
            groupIds.has(service.groupId)
    )
    const serviceEnvironments: TreeState['serviceEnvironments'] = {}
    for (const service of services) {
        const chosen = state.serviceEnvironments[service.id]
        if (chosen !== undefined) serviceEnvironments[service.id] = chosen
    }
    return { services, serviceEnvironments }
}

export function fromView(
    view: GroupTreeView,
    previous: TreeState = EMPTY_TREE
): TreeState {
    const local = localOnly(previous, view)
    // The API's root has a real uuid; a service with no group yet lands there.
    const rootId =
        view.groups.find((group) => group.parentId === null)?.id ?? ROOT_ID
    const settings: TreeState['settings'] = view.settings.map((setting) => ({
        id: setting.id,
        nodeId: setting.groupId,
        key: setting.key,
        value: setting.value,
        enforced: setting.enforced,
        // The API accepts any environment name now; this store's vocabulary still lists the four
        // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
        envKind: setting.envKind as TreeState['settings'][number]['envKind'],
    }))
    for (const allow of view.allows) {
        const match = settings.find(
            (entry) =>
                entry.nodeId === allow.groupId &&
                entry.key === allow.key &&
                entry.envKind === allow.envKind
        )
        if (match !== undefined) {
            match.allow = allow.allow
            continue
        }
        settings.push({
            id: allow.id,
            nodeId: allow.groupId,
            key: allow.key,
            value: null as never,
            enforced: false,
            envKind: allow.envKind as TreeState['settings'][number]['envKind'],
            allow: allow.allow,
        })
    }
    const root = view.groups.find((group) => group.parentId === null)
    return {
        version: view.version ?? root?.version ?? previous.version ?? 1,
        groups: view.groups.map((group) => ({
            id: group.id,
            parentId: group.parentId,
            slug: group.slug,
            name: group.name,
            description: group.description ?? '',
            projectId: group.projectId,
            reserved: group.reserved,
        })),
        services: [
            ...view.services.map((service) => ({
                id: service.id,
                groupId: service.groupId ?? rootId,
                slug: service.slug,
                name: service.name,
                projectId: service.projectId,
                type: service.type,
                providerId: service.providerId,
                port: service.port,
            })),
            ...local.services,
        ],
        settings,
        environments: view.environments.map((environment) => ({
            id: environment.id,
            nodeId: environment.groupId,
            name: environment.name,
            kind: environment.kind,
            order: environment.order,
            enforced: environment.enforced,
        })),
        serviceEnvironments: {
            ...Object.fromEntries(
                view.serviceEnvironments.map((entry) => [
                    entry.serviceId,
                    entry.environmentIds,
                ])
            ),
            ...local.serviceEnvironments,
        },
        blueprints: view.blueprints.map((blueprint) => ({
            nodeId: blueprint.groupId,
            stack: blueprint.stack,
            primitive: blueprint.primitive,
            builder: blueprint.builder,
            runnerKind: blueprint.runnerKind,
            tier: blueprint.tier,
            owner: blueprint.owner,
        })),
        ports: view.ports.map((port) => ({ ...port, exposure: port.exposure })),
        bindings: view.bindings.map((binding) => ({ ...binding })),
        policies: view.policies.map((policy) => ({ ...policy })),
    }
}

/** A service with no project behind it exists only in this browser: the API would refuse the whole save for it. */
const isStored = (service: { projectId: string | null }): boolean =>
    service.projectId !== null

export function toApply(state: TreeState): GroupApplyView {
    const stored = new Set(
        state.services.filter(isStored).map((service) => service.id)
    )
    return {
        expectedVersion: state.version ?? 1,
        groups: state.groups.map((group) => ({
            id: group.id,
            parentId: group.parentId,
            name: group.name,
            slug: group.slug,
            description: group.description === '' ? null : group.description,
            projectId: group.projectId,
            reserved: group.reserved,
        })),
        services: state.services
            .filter(isStored)
            .map((service) => ({ id: service.id, groupId: service.groupId })),
        settings: state.settings
            .filter((setting) => !isAllowOnly(setting))
            .map((setting) => ({
                id: setting.id,
                groupId: setting.nodeId,
                key: setting.key,
                value: setting.value,
                enforced: setting.enforced,
                // The API accepts any environment name now; this store's vocabulary still lists the four
                // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
                envKind: setting.envKind,
            })),
        allows: state.settings.flatMap((setting) =>
            setting.allow === undefined || setting.allow === null
                ? []
                : [
                      {
                          // An allow-only entry keeps its own id; otherwise the entry id belongs to the setting row.
                          id: isAllowOnly(setting)
                              ? setting.id
                              : treeId('allow'),
                          groupId: setting.nodeId,
                          key: setting.key,
                          // The API accepts any environment name now; this store's vocabulary still lists the four
                          // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
                          envKind: setting.envKind,
                          allow: setting.allow,
                      },
                  ]
        ),
        environments: state.environments.map((environment) => ({
            id: environment.id,
            groupId: environment.nodeId,
            name: environment.name,
            kind: environment.kind,
            order: environment.order,
            enforced: environment.enforced,
        })),
        serviceEnvironments: Object.entries(state.serviceEnvironments)
            .filter(([serviceId]) => stored.has(serviceId))
            .map(([serviceId, environmentIds]) => ({
                serviceId,
                environmentIds,
            })),
        blueprints: state.blueprints.map((blueprint) => ({
            groupId: blueprint.nodeId,
            stack: blueprint.stack,
            primitive: blueprint.primitive,
            builder: blueprint.builder,
            runnerKind: blueprint.runnerKind,
            tier: blueprint.tier,
            owner: blueprint.owner,
        })),
        ports: state.ports.map((port) => ({ ...port })),
        bindings: state.bindings.map((binding) => ({ ...binding })),
        policies: state.policies.map((policy) => ({ ...policy })),
    }
}
