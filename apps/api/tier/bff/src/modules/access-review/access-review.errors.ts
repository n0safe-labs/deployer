import { domainError } from '@n0safe-labs/effect-core'

/**
 * The campaign id named nothing this caller can review.
 *
 * `not_found` (404): a well-formed UUID with no row is a dead link, not a validation
 * failure, and a page should say so instead of rendering an empty campaign.
 */
export class AccessReviewNotFoundError extends domainError(
    'AccessReviewNotFoundError',
    'not_found'
)<{ readonly campaignId: string }>() {
    override publicMessage(): string {
        return 'That access review does not exist.'
    }
}

/** The item is not part of the campaign named in the path. */
export class AccessReviewItemNotFoundError extends domainError(
    'AccessReviewItemNotFoundError',
    'not_found'
)<{ readonly itemId: string }>() {
    override publicMessage(): string {
        return 'That grant is not part of this access review.'
    }
}

/**
 * The campaign is not in a state that accepts this action.
 *
 * A draft must be started before decisions; a completed or cancelled campaign is immutable.
 * `conflict` (409): the request is valid, the row's state is not.
 */
export class AccessReviewStateError extends domainError(
    'AccessReviewStateError',
    'conflict'
)<{ readonly status: string; readonly action: string }>() {
    override publicMessage(): string {
        return `This access review is ${this.status}; it cannot ${this.action}.`
    }
}

/**
 * Completion was asked for while items still have no decision.
 *
 * The count is in the message because the screen's only useful next step is "decide the rest",
 * and the campaign detail carries the exact undecided count too. Refusing is deliberate: a
 * default "keep" would silently recertify access nobody looked at.
 */
export class AccessReviewUndecidedError extends domainError(
    'AccessReviewUndecidedError',
    'conflict'
)<{ readonly undecided: number }>() {
    override publicMessage(): string {
        return `${String(this.undecided)} ${this.undecided === 1 ? 'grant has' : 'grants have'} no decision yet. Decide every grant before completing the review.`
    }
}

/**
 * A reviewer tried to revoke their own access.
 *
 * Self-review is not evidence. The guard applies to the decision actor, not to the campaign
 * creator, because a campaign may be completed by another administrator later.
 */
export class AccessReviewSelfRevokeError extends domainError(
    'AccessReviewSelfRevokeError',
    'forbidden'
)() {
    override publicMessage(): string {
        return 'You cannot revoke your own access in a review. Ask another reviewer to decide it.'
    }
}

/**
 * The revoke would remove the organization's last owner.
 *
 * Identity guards this too; the BFF checks first so the campaign records a readable
 * `apply_error` instead of a raw service refusal, and so the decision step can refuse before the
 * evidence is written. `conflict` because another owner is the way out, not a different input.
 */
export class AccessReviewLastOwnerError extends domainError(
    'AccessReviewLastOwnerError',
    'conflict'
)() {
    override publicMessage(): string {
        return 'That account is the organization’s last owner. Transfer ownership before revoking it.'
    }
}

/**
 * The row is already applied; a decision may no longer change.
 *
 * This is reachable only when a partial completion applied some revokes and left the campaign
 * active. Re-deciding an applied grant would make the stored decision disagree with reality.
 */
export class AccessReviewAppliedError extends domainError(
    'AccessReviewAppliedError',
    'conflict'
)() {
    override publicMessage(): string {
        return 'That grant was already revoked by this review; its decision can no longer change.'
    }
}

/**
 * Identity could not be read while the campaign was being snapshotted or applied.
 *
 * `bad_gateway` (502): the BFF is healthy, the dependency is not. The caller can retry the same
 * start/complete; the campaign's persisted state is unchanged by a failed snapshot.
 */
export class AccessReviewIdentityUnavailableError extends domainError(
    'AccessReviewIdentityUnavailableError',
    'bad_gateway'
)<{ readonly operation: string }>() {
    override publicMessage(): string {
        return `The identity service could not ${this.operation}. Try again.`
    }
}

/**
 * A role-scoped campaign was asked to revoke a grant with no reason recorded.
 *
 * `validation` (400): the review itself is the evidence for taking a role away, so a role
 * revoke without a note would leave the export saying access vanished for no stated reason.
 * Organization and project campaigns keep their existing optional-note behaviour.
 */
export class AccessReviewReasonRequiredError extends domainError(
    'AccessReviewReasonRequiredError',
    'validation'
)() {
    override publicMessage(): string {
        return 'A revoke needs a reason: the review is the evidence.'
    }
}

/**
 * The session has no active organization, so there is no tenant to review.
 *
 * `validation` (400): the caller must switch to an organization first. Reads answer an empty
 * page instead, because a missing tenant is not an error for a list.
 */
export class AccessReviewNoOrganizationError extends domainError(
    'AccessReviewNoOrganizationError',
    'validation'
)() {
    override publicMessage(): string {
        return 'Choose an organization before starting an access review.'
    }
}

/**
 * The caller is not on the campaign's frozen reviewer list.
 *
 * `forbidden` (403): the role is capable and the campaign exists, but this review names other
 * reviewers. Checked after the tenant check and before any state/item probe so a non-reviewer
 * cannot learn whether the campaign is active or which items exist.
 */
export class AccessReviewNotReviewerError extends domainError(
    'AccessReviewNotReviewerError',
    'forbidden'
)() {
    override publicMessage(): string {
        return 'You are not a reviewer on this access review.'
    }
}

/**
 * The caller is named on the campaign but is no longer an organization owner or admin.
 *
 * `forbidden` (403): the live membership role is checked rather than trusting a campaign row
 * frozen when the review was composed. A removed member or a downgraded role cannot act.
 */
export class AccessReviewReviewerCapabilityError extends domainError(
    'AccessReviewReviewerCapabilityError',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/**
 * A reminder was requested while no mail transport can send it.
 *
 * `dependency_missing` (424): the attempt is persisted as `refused` first, then this refusal
 * names the missing dependency and the manual path. Never `sent` without a real transport.
 */
export class AccessReviewReminderUnavailableError extends domainError(
    'AccessReviewReminderUnavailableError',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly reason: string
    readonly reminderId: string
}>() {
    override publicMessage(): string {
        return this.reason
    }
}

/**
 * A campaign was composed with no reviewer.
 *
 * `validation` (400): a review nobody is named to decide cannot be completed honestly. The
 * contract also requires at least one id; the service keeps the check for direct callers.
 */
export class AccessReviewReviewerRequiredError extends domainError(
    'AccessReviewReviewerRequiredError',
    'validation'
)() {
    override publicMessage(): string {
        return 'Choose at least one reviewer for this access review.'
    }
}

/**
 * A named reviewer is not a member of the active organization.
 *
 * `validation` (400): reviewers are resolved against the live member directory at create time;
 * an unknown id would fail the reviewer gate for that person without saying why.
 */
export class AccessReviewUnknownReviewerError extends domainError(
    'AccessReviewUnknownReviewerError',
    'validation'
)<{ readonly reviewerIds: readonly string[] }>() {
    override publicMessage(): string {
        const ids = this.reviewerIds.join(', ')
        return ids === ''
            ? 'One or more reviewers are not members of this organization.'
            : `These reviewers are not members of this organization: ${ids}.`
    }
}

/**
 * A scoped reviewer token tried to decide its own grant/access.
 *
 * Distinct from `AccessReviewSelfRevokeError`: the token surface refuses every
 * decision on an item whose subject is the reviewer (four-eyes), not only a
 * self revoke. `forbidden` (403); no state is written.
 */
export class AccessReviewSelfReviewError extends domainError(
    'AccessReviewSelfReviewError',
    'forbidden'
)() {
    override publicMessage(): string {
        return 'You cannot decide your own access in a review. Ask another reviewer to decide it.'
    }
}

/** A reviewer assignment was requested for someone not named on the campaign. */
export class AccessReviewReviewerNotNamedError extends domainError(
    'AccessReviewReviewerNotNamedError',
    'validation'
)<{ readonly reviewerUserId: string }>() {
    override publicMessage(): string {
        return 'That reviewer is not named on this access review.'
    }
}

/** A reminder setting or reviewer assignment input failed service-side validation. */
export class AccessReviewExtensionInvalidError extends domainError(
    'AccessReviewExtensionInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** The reviewer assignment id names nothing on the campaign in the caller's tenant. */
export class AccessReviewReviewerAssignmentNotFoundError extends domainError(
    'AccessReviewReviewerAssignmentNotFoundError',
    'not_found'
)<{ readonly assignmentId: string }>() {
    override publicMessage(): string {
        return 'That reviewer access assignment does not exist.'
    }
}

/**
 * The presented reviewer token matched no assignment.
 *
 * Generic `unauthorized` refusal: an unknown/malformed token and a wrong
 * campaign binding probe cannot be distinguished from a nonexistent credential.
 * A valid token that is revoked or expired gets its explicit typed refusal below
 * because possession of the 256-bit secret is already proven by the hash lookup.
 */
export class AccessReviewReviewerTokenInvalidError extends domainError(
    'AccessReviewReviewerTokenInvalidError',
    'unauthorized'
)() {
    override publicMessage(): string {
        return 'That reviewer access token is not valid.'
    }
}

export class AccessReviewReviewerTokenRevokedError extends domainError(
    'AccessReviewReviewerTokenRevokedError',
    'unauthorized'
)() {
    override publicMessage(): string {
        return 'That reviewer access token was revoked.'
    }
}

export class AccessReviewReviewerTokenExpiredError extends domainError(
    'AccessReviewReviewerTokenExpiredError',
    'unauthorized'
)() {
    override publicMessage(): string {
        return 'That reviewer access token has expired.'
    }
}

/** A valid token was used against a campaign other than the one it was issued for. */
export class AccessReviewReviewerAssignmentScopeError extends domainError(
    'AccessReviewReviewerAssignmentScopeError',
    'forbidden'
)() {
    override publicMessage(): string {
        return 'That reviewer access token is not valid for this access review.'
    }
}

/**
 * The active campaign passed its deadline; the token reviewer path locks
 * decisions at the due instant. `conflict` (409); reads remain available.
 */
export class AccessReviewDueLockedError extends domainError(
    'AccessReviewDueLockedError',
    'conflict'
)<{ readonly dueAt: string }>() {
    override publicMessage(): string {
        return `This access review passed its deadline (${this.dueAt}); reviewer decisions are locked.`
    }
}
