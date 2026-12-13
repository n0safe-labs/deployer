import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    roleAssignmentCreateContract,
    roleAssignmentDeleteContract,
    roleAssignmentsListContract,
    roleEffectiveContract,
} from './assignments'
import {
    roleCreateContract,
    roleDeleteContract,
    roleUpdateContract,
} from './crud'
import { roleDecisionsContract } from './decisions'
import {
    roleEffectiveExplainContract,
    roleEffectiveSimulateContract,
} from './effective'
import { roleSchema, roleScopeSchema } from './schema'
import {
    roleTemplateDiffContract,
    roleTemplatesListContract,
} from './templates'

const roleOps = standard.zod(roleSchema, 'role')

/**
 * The roles this deployment knows.
 *
 * `role:read` guards it. The list is what the role picker and the permission matrix read, so it is
 * not public: the permissions a role grants describe what an attacker gains by stealing an
 * account with it.
 */
export const roleListContract = roleOps
    .list()
    .path('/roles')
    .input((b) => b.query(z.object({ scope: roleScopeSchema.optional() })))
    .output(z.object({ data: z.array(roleSchema) }))
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The role namespace the BFF delegates to `identity`. */
export const roleContract = oc.router({
    list: roleListContract,
    create: roleCreateContract,
    update: roleUpdateContract,
    delete: roleDeleteContract,
    assignments: roleAssignmentsListContract,
    assign: roleAssignmentCreateContract,
    unassign: roleAssignmentDeleteContract,
    effective: roleEffectiveContract,
    templates: roleTemplatesListContract,
    templateDiff: roleTemplateDiffContract,
    explain: roleEffectiveExplainContract,
    simulate: roleEffectiveSimulateContract,
    decisions: roleDecisionsContract,
})

export * from './schema'
export * from './crud'
export * from './assignments'
export * from './templates'
export * from './effective'
export * from './decisions'
