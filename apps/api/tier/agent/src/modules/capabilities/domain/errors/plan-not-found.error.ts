import { domainError } from '@n0safe-labs/effect-core'

/** No plan exists for the presented hash (never issued, evicted, or replanned away). */
export class PlanNotFound extends domainError('PlanNotFound', 'not_found')<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The confirmation plan was not found; create a new plan first'
    }
}
