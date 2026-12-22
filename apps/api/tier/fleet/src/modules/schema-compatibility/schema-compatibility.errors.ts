import { domainError } from '@n0safe-labs/effect-core'

import type { SchemaCompatibilityRefusalCode } from '@deployer/fleet-contracts/modules/schema-compatibility/schemas'

/**
 * A join, readiness, upgrade, consensus or schema report was refused by the
 * compatibility gate. Persisted/returned state is never idealised: the refusal
 * carries the code, reason and (when known) the missing dependency + manual path.
 */
export class SchemaCompatibilityRefused extends domainError(
    'SchemaCompatibilityRefused',
    'conflict'
)<{
    readonly code: SchemaCompatibilityRefusalCode
    readonly reason: string
    readonly dependency?: string
    readonly manualPath?: string
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            ...(this.dependency === undefined
                ? {}
                : { dependency: this.dependency }),
            ...(this.manualPath === undefined
                ? {}
                : { manualPath: this.manualPath }),
        }
    }
}

/** Consensus CAS write lost a race with another writer. */
export class SchemaCompatibilityConflict extends domainError(
    'SchemaCompatibilityConflict',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly expectedRecordVersion?: number | null
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            expectedRecordVersion: this.expectedRecordVersion ?? null,
        }
    }
}

/** A schema-version report or consensus input was invalid. */
export class SchemaCompatibilityValidation extends domainError(
    'SchemaCompatibilityValidation',
    'validation'
)<{
    readonly reason: string
    readonly field?: string
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            reason: this.reason,
            ...(this.field === undefined ? {} : { field: this.field }),
        }
    }
}

/** A required compatibility input source is unavailable. */
export class SchemaCompatibilityDependency extends domainError(
    'SchemaCompatibilityDependency',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath?: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} [dependency: ${this.dependency}]`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            dependency: this.dependency,
            reason: this.reason,
            ...(this.manualPath === undefined
                ? {}
                : { manualPath: this.manualPath }),
        }
    }
}

export type SchemaCompatibilityDomainError =
    | SchemaCompatibilityRefused
    | SchemaCompatibilityConflict
    | SchemaCompatibilityValidation
    | SchemaCompatibilityDependency
