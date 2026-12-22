import { domainError } from '@n0safe-labs/effect-core'

/** The commit (or a file in it) breaks a rule. `reason` is written for the caller. */
export class ConfigRepoInvalid extends domainError(
    'ConfigRepoInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The plan the caller approved is not the plan that would run (HEAD moved, state changed, tree dirty). */
export class ConfigRepoConflict extends domainError(
    'ConfigRepoConflict',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The commit is unsigned/unauthorized, or the caller may not apply config. */
export class ConfigRepoForbidden extends domainError(
    'ConfigRepoForbidden',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** git itself failed (missing binary, corrupt object, unreachable remote). */
export class ConfigRepoUnavailable extends domainError(
    'ConfigRepoUnavailable',
    'bad_gateway'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** A commit a rollback targets was never applied by this platform. */
export class ConfigRevisionNotFound extends domainError(
    'ConfigRevisionNotFound',
    'not_found'
)<{ readonly commit: string }>() {
    override publicData() {
        return { commit: this.commit }
    }
    override publicMessage() {
        return `Commit "${this.commit}" has no applied config revision`
    }
}

/** A revision id (PROJ-029) does not exist in the ledger. */
export class ConfigRevisionMissing extends domainError(
    'ConfigRevisionMissing',
    'not_found'
)<{ readonly revisionId: string }>() {
    override publicData() {
        return { revisionId: this.revisionId }
    }
    override publicMessage() {
        return `Config revision "${this.revisionId}" does not exist`
    }
}

/** A config-repo connection id is unknown in the active tenant. */
export class ConfigRepoConnectionNotFound extends domainError(
    'ConfigRepoConnectionNotFound',
    'not_found'
)<{ readonly connectionId: string }>() {
    override publicData() {
        return { connectionId: this.connectionId }
    }
    override publicMessage() {
        return `Config repository connection "${this.connectionId}" does not exist in this organization`
    }
}

export type ConfigRepoFailure =
    | ConfigRepoInvalid
    | ConfigRepoConflict
    | ConfigRepoForbidden
    | ConfigRepoUnavailable
    | ConfigRevisionNotFound
    | ConfigRevisionMissing
    | ConfigRepoConnectionNotFound
