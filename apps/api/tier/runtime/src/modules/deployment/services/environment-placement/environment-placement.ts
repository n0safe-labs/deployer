/**
 * DEPLOY: which environments a service may deploy into.
 *
 * `group_service_environments` is the tree's placement choice: one row per declared
 * environment a service opted into. A service with no rows has made no choice and
 * keeps the pre-placement behaviour (every environment of its project); a service
 * with rows may deploy only into the declared environments it selected.
 *
 * The declaration carries a NAME (the tree has no environment ids of its own that a
 * deployment knows). Deployments address a project environment row, so the rule
 * compares the candidate's stored name with the declaration names. Pure, so the
 * allow/refuse decision is testable without a database.
 */
export function environmentPlacementAllows(
    placementNames: readonly string[],
    candidateName: string
): boolean {
    if (placementNames.length === 0) return true
    return placementNames.includes(candidateName)
}

/** The distinct declaration names of the placement rows a query returned. */
export function placementNamesOf(
    rows: readonly { readonly name: string }[]
): string[] {
    return [...new Set(rows.map((row) => row.name))]
}
