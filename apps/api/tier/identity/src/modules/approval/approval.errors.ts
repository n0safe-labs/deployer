import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not do this. `reason` is a sentence written for the client. */
export class ApprovalForbidden extends domainError(
    'ApprovalForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** An otherwise allowed action whose approval is missing; keeps the `ApprovalForbidden` tag. */
export class ApprovalRequired extends ApprovalForbidden {
    readonly actionHash: string
    constructor(args: {
        readonly actionHash: string
        readonly reason?: string
    }) {
        super({
            reason:
                args.reason ??
                `approval_required: ask another admin to approve action ${args.actionHash}`,
        })
        this.actionHash = args.actionHash
    }
}

/** The input breaks a rule about what a request is. */
export class ApprovalInvalid extends domainError(
    'ApprovalInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** No policy exists for the action type/permission; asking must write no ledger row. */
export class ApprovalPolicyMissing extends ApprovalInvalid {
    readonly actionType: string | null
    constructor(args: {
        readonly actionType?: string
        readonly permission?: string
    }) {
        const subject =
            args.actionType !== undefined
                ? `action type "${args.actionType}"`
                : `permission "${args.permission ?? ''}"`
        super({
            reason: `approval_policy_missing: no approval policy is declared for ${subject}`,
        })
        this.actionType = args.actionType ?? null
    }
}

/** The request exists but its approval window closed before it was consumed/decided. */
export class ApprovalExpired extends ApprovalInvalid {
    readonly actionHash: string | null
    constructor(
        args: {
            readonly requestId?: string
            readonly actionHash?: string
        } = {}
    ) {
        super({
            reason:
                args.requestId !== undefined
                    ? `approval_expired: approval request "${args.requestId}" has expired`
                    : 'approval_expired: the approval request has expired',
        })
        this.actionHash = args.actionHash ?? null
    }
}

/** An approval was approved and then spent; replay must not run the action again. */
export class ApprovalAlreadyConsumed extends domainError(
    'ApprovalAlreadyConsumed',
    'conflict'
)<{
    readonly actionHash?: string
    readonly reason?: string
}>() {
    override publicMessage() {
        return (
            this.reason ??
            'approval_already_consumed: the approval for this action was already consumed'
        )
    }
}

export class ApprovalNotFound extends domainError(
    'ApprovalNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `approval request "${this.id}" was not found`
    }
}

export type ApprovalFailure =
    | ApprovalForbidden
    | ApprovalRequired
    | ApprovalInvalid
    | ApprovalPolicyMissing
    | ApprovalExpired
    | ApprovalAlreadyConsumed
    | ApprovalNotFound
    | import('./approval.repository').ApprovalRepositoryFailure
