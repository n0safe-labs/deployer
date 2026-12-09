import z from 'zod/v4'

/**
 * Plans and their entitlements.
 *
 * ── WHY ONE RECORD HOLDS EVERY LIMIT ────────────────────────────────────────
 * Seats, projects, services, deployment concurrency, deploys per month and
 * storage used to be scattered: a hardcoded collaborator limit in the project
 * aggregate, a service-count default in the project settings, a concurrency
 * default in the deployment queue and a storage cap nothing enforced. A plan is
 * the ONE place a capacity decision is written down, so "which ceiling applies"
 * has a single answer and a screen can show usage against it.
 *
 * The catalogue below is the seed the migration writes. `platform_plans` is the
 * table; keeping the seed values in the contract package lets the UI label a
 * plan and lets a spec assert the same numbers the database starts with.
 */

export const PROJECT_PLAN_IDS = [
    'free',
    'starter',
    'team',
    'enterprise',
] as const

export const projectPlanIdSchema = z.enum(PROJECT_PLAN_IDS)
export type ProjectPlanId = z.output<typeof projectPlanIdSchema>

/**
 * Every capacity an entitlement can bound.
 *
 * `seats` counts people on a project INCLUDING the owner (the owner occupies
 * one seat without a collaborator row). The others are plain counts.
 */
export const planEntitlementsSchema = z.object({
    /** People on one project, owner included. */
    seats: z.int().nonnegative(),
    /** Projects one owner may hold, archived projects excluded. */
    projects: z.int().nonnegative(),
    /** Services (roots and sub-services) one project may hold. */
    services: z.int().nonnegative(),
    /** Deployment jobs one project may have queued or running at once. */
    concurrency: z.int().nonnegative(),
    /** Deployment attempts one project may create in a calendar month. */
    deploysPerMonth: z.int().nonnegative(),
    /** Measured volume + build-artifact bytes one project may hold. */
    storageBytes: z.number().int().nonnegative(),
})
export type PlanEntitlements = z.output<typeof planEntitlementsSchema>

/** One plan record as the metering screen and the project read model see it. */
export const projectPlanSchema = z.object({
    id: projectPlanIdSchema,
    name: z.string().min(1),
    description: z.string().nullable(),
    entitlements: planEntitlementsSchema,
})
export type ProjectPlan = z.output<typeof projectPlanSchema>

const GIB = 1024 ** 3

/**
 * The shipped plans. `free` keeps the limits the platform enforced before plans
 * existed (20 services, concurrency 3, 50 seats, a 10 GiB storage default), so
 * introducing plans does not silently tighten an existing installation. The
 * larger plans widen them; an operator can edit a row without a deploy.
 */
export const PROJECT_PLAN_CATALOG: readonly ProjectPlan[] = [
    {
        id: 'free',
        name: 'Free',
        description: 'The default plan for every project created without one.',
        entitlements: {
            seats: 50,
            projects: 100,
            services: 20,
            concurrency: 3,
            deploysPerMonth: 1_000,
            storageBytes: 10 * GIB,
        },
    },
    {
        id: 'starter',
        name: 'Starter',
        description: 'For a small team running a few production services.',
        entitlements: {
            seats: 100,
            projects: 250,
            services: 50,
            concurrency: 5,
            deploysPerMonth: 5_000,
            storageBytes: 100 * GIB,
        },
    },
    {
        id: 'team',
        name: 'Team',
        description: 'For an engineering team with many projects and previews.',
        entitlements: {
            seats: 250,
            projects: 1_000,
            services: 200,
            concurrency: 10,
            deploysPerMonth: 25_000,
            storageBytes: 500 * GIB,
        },
    },
    {
        id: 'enterprise',
        name: 'Enterprise',
        description: 'For a large installation with dedicated capacity.',
        entitlements: {
            seats: 1_000,
            projects: 5_000,
            services: 500,
            concurrency: 50,
            deploysPerMonth: 250_000,
            storageBytes: 5 * 1024 * GIB,
        },
    },
]

export const DEFAULT_PROJECT_PLAN_ID: ProjectPlanId = 'free'

/** The plan record for an id, falling back to the default plan. */
export function projectPlanById(
    planId: string | null | undefined
): ProjectPlan {
    return (
        PROJECT_PLAN_CATALOG.find((plan) => plan.id === planId) ??
        defaultProjectPlan()
    )
}

/** The catalogue is seeded and non-empty; make that invariant explicit. */
function defaultProjectPlan(): ProjectPlan {
    const plan = PROJECT_PLAN_CATALOG[0]
    if (plan === undefined) {
        throw new Error('The project plan catalogue is empty')
    }
    return plan
}

/** The entitlements for an id; a missing or unknown id is the default plan. */
export function projectPlanEntitlements(
    planId: string | null | undefined
): PlanEntitlements {
    return projectPlanById(planId).entitlements
}

/** The effective cap: the smaller of a project override and the plan. */
export function effectiveEntitlement(
    planValue: number,
    projectValue: number | null | undefined
): number {
    return typeof projectValue === 'number' &&
        Number.isFinite(projectValue) &&
        projectValue >= 0
        ? Math.min(planValue, projectValue)
        : planValue
}
