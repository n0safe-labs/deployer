import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Group-level dependencies (`docs/architecture/infrastructure-graph.md` §11.1).
 *
 * A group declares that everything inside it depends on a group or one service. Every service
 * below inherits the edge; the service's own `service-dependencies` remain the leaf declaration.
 */
export const groupDependencyTargetSchema = z
    .object({
        dependsOnGroupId: z.uuid().nullable().optional(),
        dependsOnServiceId: z.uuid().nullable().optional(),
        isRequired: z.boolean().default(true),
    })
    .refine(
        (value) =>
            (value.dependsOnGroupId != null ? 1 : 0) +
                (value.dependsOnServiceId != null ? 1 : 0) ===
            1,
        { message: 'Name exactly one target: a group or a service.' }
    )

export type GroupDependencyTarget = z.output<
    typeof groupDependencyTargetSchema
>

export const groupDependencyViewSchema = z.object({
    id: z.uuid(),
    groupId: z.uuid(),
    dependsOnGroupId: z.uuid().nullable(),
    dependsOnServiceId: z.uuid().nullable(),
    isRequired: z.boolean(),
    /** The target's display name, when it still exists. */
    targetName: z.string().nullable(),
})

export type GroupDependencyView = z.output<typeof groupDependencyViewSchema>

export const effectiveDependencySchema = z.object({
    serviceId: z.uuid(),
    dependsOnServiceId: z.uuid(),
    dependsOnName: z.string().nullable(),
    isRequired: z.boolean(),
    /** `group` means it came from an ancestor's declaration. */
    declaredBy: z.enum(['service', 'group']),
    sourceGroupId: z.uuid().optional(),
})

export const effectiveDependenciesSchema = z.object({
    serviceId: z.uuid(),
    edges: z.array(effectiveDependencySchema),
    requiredServiceIds: z.array(z.uuid()),
    optionalServiceIds: z.array(z.uuid()),
})

export type EffectiveDependenciesView = z.output<
    typeof effectiveDependenciesSchema
>

const dependencyOps = standard.zod(
    groupDependencyViewSchema,
    'groupDependency'
)

export const groupDependencyListContract = dependencyOps
    .list()
    .path('/groups/{groupId}/dependencies')
    .input((b) => b.params((p) => p`/groups/${p('groupId', z.uuid())}/dependencies`))
    .output(z.array(groupDependencyViewSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupDependencyAddContract = standard
    .zod(groupDependencyViewSchema, 'groupDependencyAdd')
    .create()
    .path('/groups/{groupId}/dependencies')
    .input((b) =>
        b
            .params((p) => p`/groups/${p('groupId', z.uuid())}/dependencies`)
            .body(groupDependencyTargetSchema)
    )
    .output(groupDependencyViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupDependencyRemoveContract = standard
    .zod(z.object({ removed: z.boolean() }), 'groupDependencyRemove')
    .delete()
    .path('/groups/{groupId}/dependencies/{id}')
    .input((b) =>
        b.params(
            (p) =>
                p`/groups/${p('groupId', z.uuid())}/dependencies/${p('id', z.uuid())}`
        )
    )
    .output(z.object({ removed: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const effectiveDependenciesContract = standard
    .zod(effectiveDependenciesSchema, 'effectiveDependencies')
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .path('/groups/dependencies/effective/{serviceId}')
    .input((b) =>
        b.params(
            (p) =>
                p`/groups/dependencies/effective/${p('serviceId', z.uuid())}`
        )
    )
    .output(effectiveDependenciesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupDependenciesContract = {
    list: groupDependencyListContract,
    add: groupDependencyAddContract,
    remove: groupDependencyRemoveContract,
    effective: effectiveDependenciesContract,
}
