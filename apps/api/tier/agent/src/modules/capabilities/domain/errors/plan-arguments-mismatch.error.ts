import { domainError } from '@n0safe-labs/effect-core'

/** The approval arguments differ from the exact arguments the plan was issued for. */
export class PlanArgumentsMismatch extends domainError(
    'PlanArgumentsMismatch',
    'validation'
)<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The approved arguments do not match the confirmation plan'
    }
}
