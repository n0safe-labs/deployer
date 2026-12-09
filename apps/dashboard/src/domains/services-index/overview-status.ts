/**
 * The three facts a service overview may state about "right now", as pure functions:
 *
 *   - the running release: the newest release in the selected instance scope that succeeded;
 *   - the last attempt: the newest release in that scope, whatever its result;
 *   - probe health: the newest stored probe for the selected instance, from the real health read.
 *
 * The newest attempt is NOT live health: a failed attempt leaves the previous success serving, and
 * a successful attempt says nothing about the probe store. Keeping the three apart here stops the
 * screen from collapsing them into one badge.
 */

export interface OverviewRelease {
    id: string
    name: string
    environment: string
    status: string
    createdAt: string
}

export interface OverviewProbe {
    status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    checkedAt: string
}

export interface OverviewProbeEnvironment {
    environmentId: string | null
    environment: string | null
    lastProbe: {
        status: OverviewProbe['status']
        observedAt: string
    } | null
}

/** The subset of the service health view the probe fact reads. */
export interface OverviewProbeSource {
    lastProbe: {
        status: OverviewProbe['status']
        observedAt: string
    } | null
    environments: readonly OverviewProbeEnvironment[] | null
}

export interface OverviewScope {
    /** The selected instance's environment name; null means all instances (or the shared one). */
    environment: string | null
    /** The project environment id that matched the name, when it resolved. */
    environmentId: string | null
}

function sameEnvironment(left: string, right: string): boolean {
    return left.trim().toLowerCase() === right.trim().toLowerCase()
}

/** A release belongs to an instance when it went to that environment. All instances = no filter. */
export function releaseInScope(
    release: Pick<OverviewRelease, 'environment'>,
    environment: string | null
): boolean {
    return (
        environment === null ||
        sameEnvironment(release.environment, environment)
    )
}

/**
 * The newest stored probe of the selected instance.
 *
 * The health read is service-wide; a probe carries the environment it observed. Matching by the
 * resolved environment id first, then by name, keeps a preview instance from showing production's
 * probe. No matching entry means this instance has no stored probe, never "healthy".
 */
export function probeInScope(
    source: OverviewProbeSource | undefined,
    scope: OverviewScope
): OverviewProbe | null {
    if (source === undefined) return null
    if (scope.environment === null) return toProbe(source.lastProbe)
    const environments = source.environments ?? []
    const entry =
        (scope.environmentId === null
            ? undefined
            : environments.find(
                  (candidate) => candidate.environmentId === scope.environmentId
              )) ??
        environments.find(
            (candidate) =>
                candidate.environment !== null &&
                sameEnvironment(candidate.environment, scope.environment ?? '')
        )
    return toProbe(entry?.lastProbe ?? null)
}

function toProbe(
    probe: { status: OverviewProbe['status']; observedAt: string } | null
): OverviewProbe | null {
    return probe === null
        ? null
        : { status: probe.status, checkedAt: probe.observedAt }
}

export type OverviewRunningFact<T extends OverviewRelease> =
    | { state: 'not-checked' }
    | { state: 'none'; loaded: number; truncated: boolean }
    | { state: 'found'; release: T }

export type OverviewAttemptFact<T extends OverviewRelease> =
    | { state: 'not-checked' }
    | { state: 'none' }
    | { state: 'found'; release: T }

export type OverviewProbeFact =
    | { state: 'not-checked' }
    | { state: 'none' }
    | { state: 'found'; probe: OverviewProbe }

export interface OverviewStatus<T extends OverviewRelease> {
    running: OverviewRunningFact<T>
    attempt: OverviewAttemptFact<T>
    probe: OverviewProbeFact
}

export interface OverviewStatusInput<T extends OverviewRelease> {
    /** The loaded release window, all environments, newest first as the server returned it. */
    releases: readonly T[]
    /** Every release the service has, not just the loaded window. */
    releasesTotal: number
    /** `notChecked` names `releases`: the deployments could not be read. */
    releasesUnread: boolean
    /** The selected instance's environment name; null for all instances. */
    environment: string | null
    probe: OverviewProbe | null
    /** False when the probe store could not be read; `probe: null` is then unknown. */
    probeChecked: boolean
}

function newest<T extends OverviewRelease>(
    releases: readonly T[]
): T | undefined {
    let best: T | undefined
    let bestTime = Number.NEGATIVE_INFINITY
    for (const release of releases) {
        const time = Date.parse(release.createdAt)
        const value = Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time
        if (best === undefined || value > bestTime) {
            best = release
            bestTime = value
        }
    }
    return best
}

/**
 * The three facts, kept apart. The running release ignores failed attempts after it; the attempt
 * ignores whether that attempt succeeded; the probe ignores both and answers only from the store.
 */
export function overviewStatus<T extends OverviewRelease>(
    input: OverviewStatusInput<T>
): OverviewStatus<T> {
    if (input.releasesUnread) {
        return {
            running: { state: 'not-checked' },
            attempt: { state: 'not-checked' },
            probe: input.probeChecked
                ? input.probe === null
                    ? { state: 'none' }
                    : { state: 'found', probe: input.probe }
                : { state: 'not-checked' },
        }
    }

    const scoped = input.releases.filter((release) =>
        releaseInScope(release, input.environment)
    )
    const latestAttempt = newest(scoped)
    const latestSuccess = newest(
        scoped.filter((release) => release.status === 'success')
    )
    const loaded = input.releases.length
    const truncated = input.releasesTotal > loaded

    return {
        running:
            latestSuccess === undefined
                ? { state: 'none', loaded, truncated }
                : { state: 'found', release: latestSuccess },
        attempt:
            latestAttempt === undefined
                ? { state: 'none' }
                : { state: 'found', release: latestAttempt },
        probe: input.probeChecked
            ? input.probe === null
                ? { state: 'none' }
                : { state: 'found', probe: input.probe }
            : { state: 'not-checked' },
    }
}
