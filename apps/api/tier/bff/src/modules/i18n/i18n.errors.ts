import { domainError } from '@n0safe-labs/effect-core'

/**
 * The locale is not one this deployment serves.
 *
 * `validation` (400): the request's shape is fine but the value is not in
 * `SUPPORTED_LOCALES`. The contract's enum already refuses it at the boundary; this
 * error is the service's own guard for a direct or future caller, and it names the
 * refused value so the screen can say what happened instead of only "invalid".
 */
export class LocalePreferenceInvalidError extends domainError(
    'LocalePreferenceInvalidError',
    'validation'
)<{ readonly locale: string }>() {
    override publicMessage() {
        return `"${this.locale}" is not a supported locale.`
    }
}
