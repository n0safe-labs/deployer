import type {
    ReleaseActionAvailability,
    ReleaseActionConsequence,
    ReleaseDetail,
    ReleasePassportManifest,
} from '@deployer/bff-contracts'

/**
 * D01 Feature 3 — the deployment action centre's judgement, as a pure function.
 *
 * The service gathers the facts (the release detail it already reads, plus
 * the passport's sealed-manifest integrity) and this module decides, per
 * action, whether it is offered and what it would do. Keeping the judgement
 * pure pins the sentences in one spec and keeps the service a forwarder.
 *
 * The rules mirror the runtime, verified against its implementations:
 *
 * - Cancel (`cancelDeploymentRun`) accepts exactly the cancellable statuses
 *   `pending, awaiting_approval, queued, building, deploying`; it stops this
 *   deployment's queued job and interrupts its build/rollout, and never
 *   touches the currently live deployment. Cancelling an `awaiting_approval`
 *   deployment also settles its approval request as rejected.
 * - Retry (`retryDeployment`) accepts only `failed` or `cancelled`. It
 *   creates a NEW deployment copying this one's source configuration and
 *   sealed manifest. The centre offers it only when the manifest's integrity
 *   was actually checked and verified — a missing/tampered/foreign manifest,
 *   or one that could not be read, is refused here with its reason stated
 *   rather than offered on a guess. (The runtime endpoint remains the final
 *   word on the write either way.)
 * - Rollback (`rollbackDeployment`) starts a new deployment from an earlier
 *   successful release of the same service and environment, which becomes
 *   live. It is offered only for a settled release (not in flight, matching
 *   the page's long-standing gate — the runtime's state-machine policy may
 *   also refuse an in-flight source, and the centre does not offer what the
 *   page never offered), with at least one rollback target read. It never
 *   restores data written since the target, nor configuration/secret values
 *   changed since: the rollback resolves those from the service's current
 *   store when its workload starts.
 *
 * Approval state binds retry and rollback: a release still waiting for a
 * decision (`awaiting_approval`, or an approval read as `pending`) is refused
 * with that reason, and an approval block that could not be read
 * (`approvalUnread`) refuses them too — `null` approval (no gate was
 * required) is a fact, an unread one is not. Cancel is exempt: the runtime
 * settles a parked approval itself when the deployment is cancelled.
 *
 * A refusal is never a guess at availability and never a silent absence: the
 * dashboard renders `refusalReason` as visible text.
 */

export type ReleaseActionFacts = {
    status: ReleaseDetail['status']
    /** The approval gate's state, or `null` when the release has no approval gate. */
    approvalStatus: NonNullable<ReleaseDetail['approval']>['status'] | null
    /** The approval block could not be read (`notChecked` named it): unknown, not absent. */
    approvalUnread: boolean
    /** Earlier successful releases a rollback may restore, newest first. */
    rollbackTargets: ReleaseDetail['rollbackTargets']
    /** The rollback-targets block could not be read: unknown, not empty. */
    rollbackUnread: boolean
    /**
     * The seal's integrity word from the passport read: `verified` only when
     * the runtime verified it. `null` when that read itself failed.
     */
    manifestIntegrity: ReleasePassportManifest['integrity'] | null
    /** The runtime's own refusal sentence when no verified manifest was handed over. */
    manifestRefusalReason: string | null
}

const CANCELLABLE = new Set([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
])

const IN_FLIGHT = new Set([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
])

const unavailable = (refusalReason: string): ReleaseActionAvailability => ({
    available: false,
    refusalReason,
    consequence: null,
})

const offered = (
    consequence: ReleaseActionConsequence
): ReleaseActionAvailability => ({
    available: true,
    refusalReason: null,
    consequence,
})

/** The shared approval gate for retry and rollback; `null` when it lets them through. */
function approvalRefusal(
    facts: ReleaseActionFacts,
    action: 'retry' | 'rollback'
): string | null {
    if (facts.approvalUnread) {
        return `This release's approval state could not be checked, so a ${action} is not offered until it can be read.`
    }
    if (
        facts.status === 'awaiting_approval' ||
        facts.approvalStatus === 'pending'
    ) {
        return action === 'retry'
            ? 'This release is waiting for approval, so it cannot be retried. Decide the approval first.'
            : 'This release is waiting for approval, so it cannot be rolled back. Decide the approval first, or cancel the deployment.'
    }
    return null
}

function cancelAction(facts: ReleaseActionFacts): ReleaseActionAvailability {
    if (!CANCELLABLE.has(facts.status)) {
        return unavailable(
            `This deployment is ${facts.status} and has settled, so there is nothing left to cancel.`
        )
    }
    return offered({
        summary:
            facts.status === 'awaiting_approval'
                ? 'The deployment stops where it is and is recorded as cancelled. Its pending approval request is settled as rejected, so nobody can approve it afterwards.'
                : 'The deployment stops where it is and is recorded as cancelled. A build or rollout already under way is interrupted.',
        stops: [
            'this deployment’s queued job and any build or rollout in progress',
        ],
        stays: [
            'the currently live deployment, if any, keeps serving untouched',
        ],
    })
}

function retryAction(facts: ReleaseActionFacts): ReleaseActionAvailability {
    if (facts.status !== 'failed' && facts.status !== 'cancelled') {
        return unavailable(
            `Only a failed or cancelled deployment can be retried. This deployment is ${facts.status}.`
        )
    }
    const approval = approvalRefusal(facts, 'retry')
    if (approval !== null) return unavailable(approval)
    if (facts.manifestIntegrity === null) {
        return unavailable(
            'The sealed manifest could not be checked, so a retry that reuses it is not offered until it can be read.'
        )
    }
    if (facts.manifestIntegrity !== 'verified') {
        return unavailable(
            facts.manifestRefusalReason ??
                `This deployment has no verified sealed manifest (it is ${facts.manifestIntegrity}), so a retry that reuses the sealed manifest is not offered.`
        )
    }
    return offered({
        summary:
            'A new deployment is started from this deployment. This deployment keeps its own record and outcome.',
        reuses: 'this deployment’s recorded source configuration and its sealed manifest — the same build definition it ran with',
        stays: [
            'the currently live deployment, if any, keeps serving until the retry succeeds',
        ],
    })
}

function rollbackAction(facts: ReleaseActionFacts): ReleaseActionAvailability {
    if (facts.rollbackUnread) {
        return unavailable(
            'The earlier successful deployments were not read, so a rollback is not offered until they can be checked.'
        )
    }
    if (facts.rollbackTargets.length === 0) {
        return unavailable(
            'There is no earlier successful deployment of this service in this environment to roll back to.'
        )
    }
    const approval = approvalRefusal(facts, 'rollback')
    if (approval !== null) return unavailable(approval)
    if (IN_FLIGHT.has(facts.status)) {
        return unavailable(
            `This deployment is ${facts.status} and still moving, so it cannot be rolled back yet. Cancel it first if it should not finish.`
        )
    }

    const target = facts.rollbackTargets[0]
    const targetName = target?.name ?? 'the earlier deployment'
    return offered({
        summary: `A new deployment makes ${targetName} live again, replacing what this deployment put live. Rolling forward again means deploying again.`,
        becomesLive: `${targetName} becomes live`,
        neverRestores: [
            'data written since that deployment ran',
            'configuration and secret values changed since then — the rollback resolves them when it starts, from the service’s current values',
        ],
    })
}

/** What each of cancel, retry and rollback would do on this release — or why it is not offered. */
export function buildReleaseActions(facts: ReleaseActionFacts): {
    cancel: ReleaseActionAvailability
    retry: ReleaseActionAvailability
    rollback: ReleaseActionAvailability
} {
    return {
        cancel: cancelAction(facts),
        retry: retryAction(facts),
        rollback: rollbackAction(facts),
    }
}
