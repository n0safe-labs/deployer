import { domainError } from '@n0safe-labs/effect-core'

/**
 * The bundled sample template could not be resolved, so the guided service
 * step cannot run. Refused instead of inventing a service: the operator gets
 * the named dependency and the manual path (create the service from the
 * Templates screen), and the guide stays resumable.
 */
export class SampleTemplateUnavailableError extends domainError(
    'SampleTemplateUnavailable',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return 'No bundled sample template is available yet. Create a service manually from Templates, then continue — or dismiss the guide.'
    }
}

/**
 * A guided step's owning service refused or could not be reached. The step
 * is recorded `failed` with this sentence as `lastError`; the guide stays
 * `in_progress` so the same step can be run again.
 */
export class GuidedDependencyError extends domainError(
    'GuidedDependencyError',
    'dependency_missing'
)<{
    readonly stepId: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return 'A service the guide depends on could not complete this step. The guide is saved where it stopped — run the step again, or do it manually from the screen named in the guide.'
    }
}
