import { domainError } from '@n0safe-labs/effect-core'

/** The plan existed but its confirmation window has closed. */
export class PlanExpired extends domainError('PlanExpired', 'conflict')<{
    readonly planHash: string
    readonly expiresAt: string
}>() {
    override publicData() {
        return { expiresAt: this.expiresAt }
    }

    override publicMessage() {
        return 'The confirmation plan has expired; create a new plan first'
    }
}
