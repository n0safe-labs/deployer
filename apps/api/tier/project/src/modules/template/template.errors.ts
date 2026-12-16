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

/**
 * Caller-supplied marketplace parameter values failed validation for the
 * exact template version being installed (D03).
 *
 * `fields` carries the structured per-field errors
 * (`TemplateParameterFieldError[]` from the contract): each entry names a
 * field and a code, never a secret value — a generated/secret key is named
 * only so the caller can remove it. The public message names the first
 * offending field so a form can focus it without parsing the reason.
 */
export class TemplateParameterInvalid extends domainError(
    'TemplateParameterInvalid',
    'validation'
)<{
    readonly reason: string
    readonly fields: readonly {
        readonly field: string
        readonly code: string
        readonly message: string
    }[]
}>() {
    override publicData() {
        return { fields: this.fields }
    }
    override publicMessage() {
        const first = this.fields[0]
        return first === undefined
            ? this.reason
            : `${first.field}: ${first.message}`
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

/**
 * A registry manifest declared its source `untrusted` and the caller did not opt
 * in. Importing it would persist untrusted config as an installable template, so
 * the refusal is a policy gate (403), not a validation message.
 */
export class TemplateRegistryUntrusted extends domainError(
    'TemplateRegistryUntrusted',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The install's runtime step failed AND the managed database it may have created
 * could not be removed.
 *
 * ── WHY THIS IS A DISTINCT REFUSAL ──────────────────────────────────────────
 * The row deletes are deliberately SKIPPED when the database delete fails: deleting
 * the service and installation would hide the one fact the operator needs (a
 * database still exists). The install therefore fails with this precise partial
 * result, carrying the database id and keeping the installation row marked failed.
 * The public message never carries the transport cause.
 */
export class TemplateInstallCompensationFailed extends domainError(
    'TemplateInstallCompensationFailed',
    'dependency_missing'
)<{ readonly databaseId: string | null; readonly reason: string }>() {
    override publicData() {
        return { databaseId: this.databaseId }
    }
    override publicMessage() {
        return this.reason
    }
}

/**
 * A real verification/rollout/registry operation needed an external capability
 * that is not configured or not reachable (deployment runner, service target,
 * registry URL/network, signing key, verification key). The refusal names the
 * dependency so the caller can act on it, and any persisted record says
 * `refused`, never `passed` or `applied`.
 */
export class TemplateDependencyUnavailable extends domainError(
    'TemplateDependencyUnavailable',
    'dependency_missing'
)<{ readonly dependency: string; readonly reason: string }>() {
    override publicData() {
        return { dependency: this.dependency }
    }
    override publicMessage() {
        return this.reason
    }
}

/** A registry manifest carried a signature that did not verify. */
export class TemplateSignatureInvalid extends domainError(
    'TemplateSignatureInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
