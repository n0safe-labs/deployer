import { domainError } from '@n0safe-labs/effect-core'

/** Something the caller named does not exist: a project, webhook, API key, environment, template... */
export class ResourceNotFound extends domainError(
    'ResourceNotFound',
    'not_found'
)<{
    readonly entity: string
    readonly id: string
}>() {
    override publicData() {
        return { entity: this.entity, id: this.id }
    }
    override publicMessage() {
        return `${this.entity} "${this.id}" was not found`
    }
}

/** Something is missing, and the refusal already says what (a message from a collaborator we do not own). */
export class ResourceMissing extends domainError(
    'ResourceMissing',
    'not_found'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The request collides with existing state. `reason` is a sentence written for the client. */
export class ProjectConflict extends domainError(
    'ProjectConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The actor may not do this. `reason` is a sentence written for the client. */
export class ProjectForbidden extends domainError(
    'ProjectForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The input breaks a rule. `reason` is a sentence written for the client. */
export class ProjectInvalid extends domainError(
    'ProjectInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * A plan entitlement would be exceeded.
 *
 * Separate from `ProjectConflict` so a client can tell "the name is taken"
 * from "this account's capacity is full", and so the numbers travel with the
 * refusal instead of only appearing in a sentence. `entitlement` is the
 * machine-readable key (`seats`, `projects`, `services`, …).
 */
export class ProjectEntitlementExceeded extends domainError(
    'ProjectEntitlementExceeded',
    'conflict'
)<{
    readonly entitlement:
        | 'seats'
        | 'projects'
        | 'services'
        | 'concurrency'
        | 'deploysPerMonth'
        | 'storageBytes'
    readonly planId: string
    readonly limit: number
    readonly used: number
    readonly requested: number
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The project is archived (`metadata.archivedAt` is stamped): reads still
 * work, every write refuses until the owner restores it. The stable
 * `PROJECT_ARCHIVED:` prefix is the machine-readable code clients branch on.
 */
export class ProjectArchived extends domainError(
    'ProjectArchived',
    'conflict'
)<{
    readonly projectId: string
}>() {
    override publicData() {
        return { projectId: this.projectId }
    }
    override publicMessage() {
        return 'PROJECT_ARCHIVED: this project is archived. Restore it before changing it.'
    }
}

/** An ownership-transfer refusal at forbidden level (not the owner / not the target). `reason` carries the stable `TRANSFER_...:` code prefix. */
export class TransferForbidden extends domainError(
    'TransferForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** An ownership-transfer refusal at conflict level (state no longer allows the hand-over). `reason` carries the stable `TRANSFER_...:` code prefix. */
export class TransferConflict extends domainError(
    'TransferConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** An invitation-token refusal at conflict level (expired / already used). `reason` carries the stable `INVITATION_...:` code prefix. */
export class InvitationConflict extends domainError(
    'InvitationConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** An invitation-token refusal at forbidden level (the caller's email does not match the invitation). `reason` carries the stable `INVITATION_...:` code prefix. */
export class InvitationForbidden extends domainError(
    'InvitationForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The environment is already in the state the caller asked to move it to
 * (E03 pause/resume): pausing a paused environment, resuming a running one.
 *
 * `code` is the machine-readable refusal (`environment_already_paused` /
 * `environment_not_paused`). The wire only carries the public message (see
 * the declarative tier's `EnvironmentPaused`), so the message itself appends
 * the literal code in parentheses — a client switching on the sentence can
 * always find the code in it.
 */
export class EnvironmentStateConflict extends domainError(
    'EnvironmentStateConflict',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.reason} (${this.code})`
    }
}

/** Every failure a project use case raises on purpose. */
export type ProjectDomainFailure =
    | ResourceNotFound
    | ProjectConflict
    | ProjectForbidden
    | ProjectInvalid
    | ProjectEntitlementExceeded
    | ProjectArchived
    | TransferForbidden
    | TransferConflict
    | InvitationConflict
    | InvitationForbidden
