import { domainError } from '@n0safe-labs/effect-core'

export type EnvironmentCloneConflictCode =
    'environment_clone_source_missing' | 'environment_clone_name_taken'

/**
 * A clone that cannot start: the source environment is missing (or belongs
 * to another project), or the target name/slug is already taken.
 *
 * `code` is the machine-readable refusal and is ALWAYS part of the public
 * message, so a client can branch on the literal code without parsing a
 * sentence — the dashboard surfaces the sentence verbatim instead of
 * inventing its own copy.
 */
export class EnvironmentCloneConflict extends domainError(
    'EnvironmentCloneConflict',
    'conflict'
)<{
    readonly code: EnvironmentCloneConflictCode
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}
