import { domainError } from '@n0safe-labs/effect-core'

/**
 * Template migration refusals (FEAT-004).
 *
 * Each refusal is its own type so a caller can branch on WHY a migration did
 * not run: a gap in the version history, a downgrade, the wrong template kind,
 * an incompatible target, a missing confirmation, or a source that moved. The
 * messages are written for the client.
 */

/** The caller asked for a real apply without confirming it. */
export class TemplateMigrationConfirmationRequired extends domainError(
    'TemplateMigrationConfirmationRequired',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** No registered transform path connects the two versions. */
export class TemplateMigrationGap extends domainError(
    'TemplateMigrationGap',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The target version is older (or newer, for a down migration) than the source. */
export class TemplateMigrationDirection extends domainError(
    'TemplateMigrationDirection',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The transform belongs to another template kind. */
export class TemplateMigrationKindMismatch extends domainError(
    'TemplateMigrationKindMismatch',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The target node fails a requirement the template declared. */
export class TemplateMigrationIncompatible extends domainError(
    'TemplateMigrationIncompatible',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The transform could not produce a valid config. */
export class TemplateMigrationInvalid extends domainError(
    'TemplateMigrationInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The stored template or installation is no longer at the previewed source. */
export class TemplateMigrationSourceMismatch extends domainError(
    'TemplateMigrationSourceMismatch',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** A template cannot be installed on a target that does not satisfy its requirements. */
export class TemplateIncompatible extends domainError(
    'TemplateIncompatible',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
