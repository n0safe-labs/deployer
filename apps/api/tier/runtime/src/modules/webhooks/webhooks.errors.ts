/** Invalid webhook configuration. `reason` is safe to return to an administrator. */
export class WebhookValidationError extends Error {
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'WebhookValidationError'
    }
}

/** A subscription or delivery row that does not exist. */
export class WebhookNotFoundError extends Error {
    constructor(readonly id: string) {
        super(`Webhook '${id}' not found`)
        this.name = 'WebhookNotFoundError'
    }
}
