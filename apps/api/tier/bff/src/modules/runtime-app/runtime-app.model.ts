import {
    runtimeAppProcedureIds,
    runtimeFeatureSchema,
    runtimeScopeSchema,
    type RuntimeAppPolicy,
    type RuntimeAppPolicyScopeKind,
} from '@deployer/bff-contracts/modules/runtime-app'

/**
 * Pure runtime-capability-policy rules the BFF service and its spec share.
 *
 * `scopeRef` must equal the one typed target id, and the other target ids must be
 * null. Resolving that shape in one place keeps create from drifting from the
 * database CHECK; validation against the runtime-app vocabularies runs on the
 * values that will actually be stored.
 */

export type RuntimeAppPolicyRecord = RuntimeAppPolicy

export type NewRuntimeAppPolicyRecord = {
    readonly scopeKind: RuntimeAppPolicyScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly allowedFeatures: RuntimeAppPolicy['allowedFeatures']
    readonly deniedProcedures: RuntimeAppPolicy['deniedProcedures']
    readonly allowedScopes: RuntimeAppPolicy['allowedScopes']
    readonly updatedBy: string | null
}

export type RuntimeAppPolicyPatch = {
    readonly allowedFeatures?: RuntimeAppPolicy['allowedFeatures']
    readonly deniedProcedures?: RuntimeAppPolicy['deniedProcedures']
    readonly allowedScopes?: RuntimeAppPolicy['allowedScopes']
    readonly updatedBy?: string | null
}

export type RuntimeAppPolicyScopeSelection = {
    readonly scopeKind: RuntimeAppPolicyScopeKind
    readonly projectId: string | null
    readonly deploymentId: string | null
}

export type RuntimeAppPolicyScopeFields = {
    readonly scopeKind: RuntimeAppPolicyScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly deploymentId: string | null
}

export type RuntimeAppPolicyScopeResolution =
    | { readonly ok: true; readonly fields: RuntimeAppPolicyScopeFields }
    | { readonly ok: false; readonly reason: string }

/** Turn a scope selection into coherent columns, or say which target is wrong. */
export function resolveRuntimeAppPolicyScope(
    selection: RuntimeAppPolicyScopeSelection,
    organizationId: string
): RuntimeAppPolicyScopeResolution {
    switch (selection.scopeKind) {
        case 'organization':
            if (
                selection.projectId !== null ||
                selection.deploymentId !== null
            ) {
                return {
                    ok: false,
                    reason: 'An organization policy must not name a project or deployment.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'organization',
                    scopeRef: organizationId,
                    projectId: null,
                    deploymentId: null,
                },
            }
        case 'project':
            if (selection.deploymentId !== null) {
                return {
                    ok: false,
                    reason: 'A project policy must not name a deployment.',
                }
            }
            if (selection.projectId === null) {
                return {
                    ok: false,
                    reason: 'Choose the project this policy applies to.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'project',
                    scopeRef: selection.projectId,
                    projectId: selection.projectId,
                    deploymentId: null,
                },
            }
        case 'deployment':
            if (selection.projectId !== null) {
                return {
                    ok: false,
                    reason: 'A deployment policy must not name a project.',
                }
            }
            if (selection.deploymentId === null) {
                return {
                    ok: false,
                    reason: 'Choose the deployment this policy applies to.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'deployment',
                    scopeRef: selection.deploymentId,
                    projectId: null,
                    deploymentId: selection.deploymentId,
                },
            }
    }
}

/** Field rules the contract cannot express without knowing the merged row. */
export function validateRuntimeAppPolicyFields(input: {
    readonly allowedFeatures?: readonly string[]
    readonly deniedProcedures?: readonly string[]
    readonly allowedScopes?: readonly string[]
}): string[] {
    const problems: string[] = []

    if (input.allowedFeatures !== undefined) {
        const unknown = input.allowedFeatures.filter(
            (feature) =>
                !(runtimeFeatureSchema.options as readonly string[]).includes(
                    feature
                )
        )
        if (unknown.length > 0) {
            problems.push(
                `Unknown runtime feature${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`
            )
        }
    }

    if (input.deniedProcedures !== undefined) {
        const unknown = input.deniedProcedures.filter(
            (procedure) => !runtimeAppProcedureIds.includes(procedure)
        )
        if (unknown.length > 0) {
            problems.push(
                `Unknown runtime procedure${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`
            )
        }
    }

    if (input.allowedScopes !== undefined) {
        const unknown = input.allowedScopes.filter(
            (scope) =>
                !(runtimeScopeSchema.options as readonly string[]).includes(
                    scope
                )
        )
        if (unknown.length > 0) {
            problems.push(
                `Unknown runtime scope${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`
            )
        }
    }

    return problems
}
