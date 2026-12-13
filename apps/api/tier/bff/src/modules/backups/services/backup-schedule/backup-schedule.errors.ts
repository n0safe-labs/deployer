import { domainError } from '@n0safe-labs/effect-core'

/**
 * The schedule body broke a rule the contract cannot express on its own.
 *
 * `validation` (400). The contract already bounds the fields, so this is the
 * server-side backstop for a direct client or a second writer; the sentence
 * names the field and the range instead of echoing the value.
 */
export class BackupScheduleInvalidError extends domainError(
    'BackupScheduleInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
