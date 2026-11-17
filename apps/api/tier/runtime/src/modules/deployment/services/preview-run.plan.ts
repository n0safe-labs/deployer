import z from 'zod/v4'

import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * PROJ-164: the PREVIEW RUN PLAN, as resolved by the preview resolver (owned elsewhere).
 *
 * This module CONSUMES that plan — it never resolves a mode, a seed or a link itself. It parses it
 * defensively, because the plan crosses a boundary and a wrong mode must fail loudly, and it holds
 * the pure rules the executor needs: which modes are owned, what a resource is called, what is
 * refused.
 */

export const previewDependencyModeSchema = z.enum([
    /** Reuse the project's stable resource (its DB, its API). Never mutated. */
    'shared',
    /** Reuse the staging resource of the same project. Never mutated. */
    'staging',
    /** A resource this run creates and owns. */
    'isolated',
    /** A throwaway resource this run creates and owns. */
    'ephemeral',
    /** A resource outside the platform; only its URL is linked. */
    'external',
])
export type PreviewDependencyMode = z.infer<typeof previewDependencyModeSchema>

export const previewDependencySeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])

export const previewRunDependencySchema = z.object({
    /** The key the plan uses in `dependsOn` and `links` (`db`, `api`, `web`). */
    key: z.string().min(1),
    /** The deployer service to deploy when the mode is owned. Absent for an external link. */
    serviceId: z.uuid().nullable().optional(),
    /** Keys this dependency must be deployed after. */
    dependsOn: z.array(z.string().min(1)).default([]),
    mode: previewDependencyModeSchema,
    /** Schema/backup seeding. Only legal on resources this run creates — never on a shared one. */
    seed: previewDependencySeedSchema.default('none'),
    /** A URL to link when the dependency is external. */
    externalUrl: z.string().min(1).nullable().optional(),
    /** A pinned resource name; the executor derives a run-scoped one when absent. */
    resourceId: z.string().min(1).nullable().optional(),
})
export type PreviewRunDependency = z.infer<typeof previewRunDependencySchema>

export const previewRunPlanSchema = z.object({
    projectId: z.uuid(),
    /** The key of the entry service (the front end): deployed after every dependency. */
    rootKey: z.string().min(1),
    dependencies: z.array(previewRunDependencySchema).min(1),
    /**
     * Resolved link values per dependency key: `{ db: { DATABASE_URL: '…' } }`. The executor injects
     * them into the environment of every deployment that depends on that key.
     */
    links: z.record(
        z.string(),
        z.record(z.string(), z.string())
    ).default({}),
})
export type PreviewRunPlan = z.infer<typeof previewRunPlanSchema>

export function parsePreviewRunPlan(value: unknown): PreviewRunPlan {
    const parsed = previewRunPlanSchema.safeParse(value)
    if (!parsed.success) {
        throw new RuntimeInvalid({
            reason: `Invalid preview run plan: ${parsed.error.issues
                .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
                .join('; ')}`,
        })
    }
    return parsed.data
}

/** Modes whose resource this run CREATES and therefore must tear down. */
export function isOwnedPreviewMode(mode: PreviewDependencyMode): boolean {
    return mode === 'isolated' || mode === 'ephemeral'
}

/**
 * The rules a resolved plan must satisfy before anything is created.
 *
 * The one that matters most: a SHARED or STAGING database is never seeded or cloned — a preview
 * must not write to the resource the real environment runs on. The resolver names the mode; this
 * refuses an unsafe combination instead of trusting it.
 */
export function assertPreviewRunSafe(plan: PreviewRunPlan): void {
    const keys = new Set<string>()
    for (const dependency of plan.dependencies) {
        if (keys.has(dependency.key)) {
            throw new RuntimeInvalid({
                reason: `Preview run plan names dependency '${dependency.key}' twice`,
            })
        }
        keys.add(dependency.key)
        if (isOwnedPreviewMode(dependency.mode) && !dependency.serviceId) {
            throw new RuntimeInvalid({
                reason: `Preview dependency '${dependency.key}' is '${dependency.mode}' but names no serviceId to deploy`,
            })
        }
        if (
            !isOwnedPreviewMode(dependency.mode) &&
            dependency.seed !== 'none'
        ) {
            throw new RuntimeInvalid({
                reason:
                    `Preview dependency '${dependency.key}' reuses a '${dependency.mode}' resource; ` +
                    `seeding it ('${dependency.seed}') would mutate a resource this run does not own. ` +
                    'A shared database is never cloned or seeded by a preview.',
            })
        }
        if (dependency.mode === 'external' && !dependency.externalUrl) {
            throw new RuntimeInvalid({
                reason: `Preview dependency '${dependency.key}' is external but has no externalUrl to link`,
            })
        }
    }
    if (!keys.has(plan.rootKey)) {
        throw new RuntimeInvalid({
            reason: `Preview run plan root '${plan.rootKey}' is not one of its dependencies`,
        })
    }
    for (const dependency of plan.dependencies) {
        for (const key of dependency.dependsOn) {
            if (!keys.has(key)) {
                throw new RuntimeInvalid({
                    reason: `Preview dependency '${dependency.key}' depends on unknown '${key}'`,
                })
            }
        }
    }
    for (const key of Object.keys(plan.links)) {
        if (!keys.has(key)) {
            throw new RuntimeInvalid({
                reason: `Preview run plan links a value for unknown dependency '${key}'`,
            })
        }
    }
}

/**
 * The name an owned resource gets. Run-scoped by construction, so two previews starting in the same
 * instant derive different names; the ledger's partial unique index is the backstop that refuses a
 * collision the resolver produced explicitly.
 */
export function previewResourceName(runId: string, key: string): string {
    const slug = key
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
    return `preview-${runId.slice(0, 8)}-${slug || 'dep'}`
}

/**
 * The environment a deployment gets: the dependency's resolved links, injected under the names the
 * plan chose. Base values the service already had are kept; a link wins because it names the
 * resource THIS run must talk to.
 */
export function injectPreviewLinks(input: {
    base: Record<string, string> | null
    links: Record<string, Record<string, string>>
    dependsOnKeys: readonly string[]
}): Record<string, string> {
    const merged: Record<string, string> = { ...(input.base ?? {}) }
    for (const key of input.dependsOnKeys) {
        for (const [name, value] of Object.entries(input.links[key] ?? {})) {
            merged[name] = value
        }
    }
    return merged
}
