import type {
    PlanEntitlements,
    ProjectPlanId,
} from '@deployer/contracts-entities'

/**
 * Capacity arithmetic for the project use cases.
 *
 * Pure, so the create, deploy and seat paths answer with the same wording and a
 * spec can exercise every boundary without a database. A limit of `0` is a real
 * refusal ("this plan allows no seats"), never "unlimited"; an absent plan is
 * resolved by `projectPlanEntitlements` before the policy runs.
 */
export type PlanEntitlementKey =
    | 'seats'
    | 'projects'
    | 'services'
    | 'concurrency'
    | 'deploysPerMonth'
    | 'storageBytes'

export type EntitlementViolation = {
    readonly entitlement: PlanEntitlementKey
    readonly planId: ProjectPlanId
    readonly limit: number
    readonly used: number
    readonly requested: number
    readonly reason: string
}

function plural(count: number, one: string, many: string): string {
    return count === 1 ? one : many
}

/**
 * Collaborator rows a plan allows. The owner occupies one seat without a
 * collaborator row, so a 50-seat plan accepts 49 invites. Never negative.
 */
export function collaboratorSeatLimit(entitlements: PlanEntitlements): number {
    return Math.max(0, entitlements.seats - 1)
}

export function checkProjectCreation(input: {
    readonly planId: ProjectPlanId
    readonly entitlements: PlanEntitlements
    readonly used: number
    readonly requested?: number
}): EntitlementViolation | null {
    const requested = input.requested ?? 1
    if (input.used + requested <= input.entitlements.projects) return null
    return {
        entitlement: 'projects',
        planId: input.planId,
        limit: input.entitlements.projects,
        used: input.used,
        requested,
        reason:
            `The ${input.planId} plan allows ${String(input.entitlements.projects)} ` +
            `${plural(input.entitlements.projects, 'project', 'projects')} per owner; ` +
            `${String(input.used)} already exist. Delete or archive a project, or ask ` +
            'an administrator to move this account to a larger plan.',
    }
}

export function checkServiceCreation(input: {
    readonly planId: ProjectPlanId
    readonly entitlements: PlanEntitlements
    readonly used: number
    readonly requested?: number
}): EntitlementViolation | null {
    const requested = input.requested ?? 1
    if (input.used + requested <= input.entitlements.services) return null
    return {
        entitlement: 'services',
        planId: input.planId,
        limit: input.entitlements.services,
        used: input.used,
        requested,
        reason:
            `The ${input.planId} plan allows ${String(input.entitlements.services)} ` +
            `${plural(input.entitlements.services, 'service', 'services')} per project; ` +
            `${String(input.used)} already exist and this request creates ` +
            `${String(requested)}. Delete a service or ask an administrator to move ` +
            'the project to a larger plan.',
    }
}

export function checkSeatAllocation(input: {
    readonly planId: ProjectPlanId
    readonly entitlements: PlanEntitlements
    readonly usedCollaborators: number
}): EntitlementViolation | null {
    const limit = collaboratorSeatLimit(input.entitlements)
    if (input.usedCollaborators < limit) return null
    return {
        entitlement: 'seats',
        planId: input.planId,
        limit,
        used: input.usedCollaborators,
        requested: 1,
        reason:
            `The ${input.planId} plan has ${String(input.entitlements.seats)} ` +
            `${plural(input.entitlements.seats, 'seat', 'seats')} including the owner, ` +
            `and all ${String(limit)} collaborator ` +
            `${plural(limit, 'seat is', 'seats are')} taken. Remove a collaborator or ` +
            'ask an administrator to move the project to a larger plan.',
    }
}

/** The most services a project may hold: the plan cap and the settings override, whichever is lower. */
export function effectiveServiceLimit(
    entitlements: PlanEntitlements,
    settingsMax: number | null | undefined
): number {
    return typeof settingsMax === 'number' &&
        Number.isFinite(settingsMax) &&
        settingsMax > 0
        ? Math.min(entitlements.services, Math.floor(settingsMax))
        : entitlements.services
}
