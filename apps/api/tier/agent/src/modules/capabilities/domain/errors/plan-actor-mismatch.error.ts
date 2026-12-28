import { domainError } from '@n0safe-labs/effect-core'

/** Another actor's plan was presented. */
export class PlanActorMismatch extends domainError(
    'PlanActorMismatch',
    'forbidden'
)<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The confirmation plan belongs to another actor'
    }
}
