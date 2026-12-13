/**
 * Group access is the project service's `groupAccess` namespace, composed into the BFF's
 * public router. The grants and the role ladder are the service's own shapes, so the
 * screen cannot drift from the rule the service enforces.
 */
export {
    groupAccessContract,
    groupGrantListContract,
    groupGrantCreateContract,
    groupGrantUpdateContract,
    groupGrantDeleteContract,
    groupEffectiveAccessContract,
    groupGrantSchema,
    groupGrantListSchema,
    groupGrantInputSchema,
    groupGrantUpdateSchema,
    groupEffectiveAccessSchema,
    groupRoleSchema,
    groupGrantSubjectTypeSchema,
} from '@deployer/project-contracts'

export type {
    GroupGrantView,
    GroupGrantInput,
    GroupEffectiveAccessView,
    GroupRole,
} from '@deployer/project-contracts'
