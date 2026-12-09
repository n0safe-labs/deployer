import type {
    ReleaseSet,
    ReleaseSetMember,
    ReleaseSetProgress,
    ReleaseSetRollbackResult,
    ReleaseSetSummary,
} from '@deployer/bff-contracts'
import type {
    DeploymentReleaseSet,
    DeploymentReleaseSetMember,
    DeploymentReleaseSetSummary,
    DeploymentReleaseSetWave,
} from '@deployer/runtime-contracts/modules/deployment/cascade'

/**
 * The runtime's release-set answer, as the mapper reads it. The aliases keep the
 * mapper's vocabulary local; the shapes are the runtime contract's own, so a
 * field renamed there fails here instead of silently mapping `undefined`.
 */
export type RuntimeReleaseSet = DeploymentReleaseSet
export type RuntimeReleaseSetMember = DeploymentReleaseSetMember
export type RuntimeReleaseSetWave = DeploymentReleaseSetWave
export type RuntimeReleaseSetSummary = DeploymentReleaseSetSummary

const iso = (value: string | Date): string => new Date(value).toISOString()

const isoOrNull = (value: string | Date | null): string | null =>
    value === null ? null : iso(value)

/** A member's deployment is still moving: it has not settled either way. */
const isRunning = (status: ReleaseSetMember['status']): boolean =>
    status === 'building' || status === 'deploying'

/**
 * Counts over the members the screen renders. `pending` is every member that
 * has not started (including one parked for approval); a cancelled member is
 * counted as failed, because it did not release.
 */
export function toReleaseSetProgress(
    members: readonly RuntimeReleaseSetMember[]
): ReleaseSetProgress {
    const progress: ReleaseSetProgress = {
        total: members.length,
        pending: 0,
        running: 0,
        succeeded: 0,
        failed: 0,
    }
    for (const member of members) {
        if (member.status === 'success') progress.succeeded += 1
        else if (member.status === 'failed' || member.status === 'cancelled') {
            progress.failed += 1
        } else if (isRunning(member.status)) progress.running += 1
        else progress.pending += 1
    }
    return progress
}

/** The services the caller asked for, de-duplicated, in the order the runtime listed them. */
export function requestedServiceIds(
    members: readonly RuntimeReleaseSetMember[]
): string[] {
    const seen = new Set<string>()
    const ids: string[] = []
    for (const member of members) {
        if (!member.requested || seen.has(member.serviceId)) continue
        seen.add(member.serviceId)
        ids.push(member.serviceId)
    }
    return ids
}

function toMember(member: RuntimeReleaseSetMember): ReleaseSetMember {
    return {
        serviceId: member.serviceId,
        serviceName: member.serviceName,
        deploymentId: member.deploymentId,
        status: member.status,
        error: member.error,
    }
}

/**
 * One release set as the screen reads it: the runtime's id becomes `id`, and the
 * progress and requested ids are counted here so they always agree with the
 * waves below them.
 *
 * `notChecked` names the sources this conversion could not read. The service
 * passes them in; an empty list means every block above is the runtime's own
 * answer, not a gap.
 */
export function toReleaseSet(
    set: RuntimeReleaseSet,
    notChecked: ReleaseSet['notChecked'] = []
): ReleaseSet {
    const members = set.waves.flatMap((wave) => wave.members)
    return {
        id: set.releaseSetId,
        projectId: set.projectId,
        environment: set.environment,
        status: set.status,
        waves: [...set.waves]
            .sort((left, right) => left.index - right.index)
            .map((wave) => ({
                index: wave.index,
                members: wave.members.map(toMember),
            })),
        progress: toReleaseSetProgress(members),
        requestedServiceIds: requestedServiceIds(members),
        createdAt: iso(set.createdAt),
        finishedAt: isoOrNull(set.finishedAt),
        notChecked,
    }
}

/** One row of the list. The set's members are not read here. */
export function toReleaseSetSummary(
    set: RuntimeReleaseSetSummary
): ReleaseSetSummary {
    return {
        id: set.releaseSetId,
        projectId: set.projectId,
        environment: set.environment,
        status: set.status,
        serviceCount: set.serviceCount,
        createdAt: iso(set.createdAt),
        finishedAt: isoOrNull(set.finishedAt),
    }
}

/** One service whose release was restored. */
export type ReleaseSetRolledBack =
    ReleaseSetRollbackResult['rolledBack'][number]

/** One service whose release could not be restored, and why. */
export type ReleaseSetRollbackFailure =
    ReleaseSetRollbackResult['failed'][number]

/**
 * The set-level verdict of a rollback.
 *
 * `succeeded` only when every service was restored, `partial` when some were,
 * and `failed` when none was; the sentence counts the same two lists the screen
 * renders, so the status never disagrees with the rows.
 */
export function toReleaseSetRollback(
    releaseSetId: string,
    results: {
        readonly rolledBack: readonly ReleaseSetRolledBack[]
        readonly failed: readonly ReleaseSetRollbackFailure[]
    }
): ReleaseSetRollbackResult {
    const restored = results.rolledBack.length
    const refused = results.failed.length
    const inProgress =
        results.rolledBack.some(
            (entry) =>
                entry.status === undefined ||
                entry.status === 'queued' ||
                entry.status === 'awaiting_approval' ||
                entry.status === 'running'
        )
    const allSucceeded =
        restored > 0 &&
        results.rolledBack.every((entry) => entry.status === 'succeeded')
    const status: ReleaseSetRollbackResult['status'] = inProgress
        ? 'in_progress'
        : restored === 0
          ? 'failed'
          : refused === 0 && allSucceeded
            ? 'succeeded'
            : refused === 0
              ? 'in_progress'
              : 'partial'

    const message = inProgress
        ? `Rollback started for ${String(restored)} ${restored === 1 ? 'service' : 'services'}; it has not been confirmed complete.`
        : status === 'succeeded'
          ? `Rolled back all ${String(restored)} ${restored === 1 ? 'service' : 'services'}.`
          : status === 'partial'
            ? `Rolled back ${String(restored)} of ${String(restored + refused)} services; ${String(refused)} could not be restored.`
            : restored === 0 && refused === 0
              ? 'The release set had no successful releases to roll back.'
              : `No service could be rolled back (${String(refused)} refused).`

    return {
        releaseSetId,
        status,
        rolledBack: [...results.rolledBack],
        failed: [...results.failed],
        message,
    }
}
