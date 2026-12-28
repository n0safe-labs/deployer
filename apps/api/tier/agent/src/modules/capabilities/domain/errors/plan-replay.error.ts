import { domainError } from '@n0safe-labs/effect-core'

/** The single-use plan was already consumed by an execution. */
export class PlanReplay extends domainError('PlanReplay', 'conflict')<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The confirmation plan has already been used; create a new plan first'
    }
}
