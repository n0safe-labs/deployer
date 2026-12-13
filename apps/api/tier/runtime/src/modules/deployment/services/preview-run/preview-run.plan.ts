import {
    previewRunPlanSchema,
    type PreviewDependencyMode,
    type PreviewRunDependency,
    type PreviewRunPlan,
} from '@deployer/runtime-contracts'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * PROJ-164: the PREVIEW RUN PLAN, as resolved by the preview resolver (owned elsewhere).
 *
 * This module CONSUMES that plan — it never resolves a mode, a seed or a link itself. It parses it
 * defensively, because the plan crosses a boundary and a wrong mode must fail loudly, and it holds
 * the pure rules the executor needs: which modes are owned, what a resource is called, what is
 * refused.
 *
 * The plan's SHAPE lives beside the procedure that carries it
 * (`@deployer/runtime-contracts/modules/deployment/previews`), so the caller is validated against
 * exactly what this module parses. These re-exports keep the domain module the one name the rest of
 * the deployment code imports the plan from.
 */

export type { PreviewDependencyMode, PreviewRunDependency, PreviewRunPlan }

export function parsePreviewRunPlan(value: unknown): PreviewRunPlan {
    const parsed = previewRunPlanSchema.safeParse(value)
    if (!parsed.success) {
        throw new RuntimeInvalid({
            reason: `Invalid preview run plan: ${parsed.error.issues
                .map(
                    (issue) =>
                        `${issue.path.join('.') || '(root)'}: ${issue.message}`
                )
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
 * A link value that is a whole-value reference (`${{api.url}}`, the form
 * `serviceDependencies.target_config.link` stores), or null when the value is
 * already concrete.
 *
 * The reference names the dependency and one field. Only `url` is resolvable at
 * execution — from the target service's own domain mapping; anything else names
 * an environment VALUE the run was never given.
 */
export function parsePreviewLinkReference(
    value: string
): { readonly service: string; readonly field: string } | null {
    const match =
        /^\$\{\{\s*(?:dep\.)?([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}$/.exec(
            value
        )
    if (!match) return null
    return { service: match[1] ?? '', field: match[2] ?? '' }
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
