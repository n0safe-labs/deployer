/** The one sentence the loader's fallback and the view both paint. */
export const DELIVERY_FRAME_DESCRIPTION =
    'Where alerts are delivered and which events each channel receives. A target is write-only: the list shows a mask, never the URL or secret.'

/**
 * The ledger's vocabulary. A suppressed attempt is not called "sent", and a test
 * is not called an alert: the words are the stored facts.
 */
export const DELIVERY_STATUS_WORD = {
    delivered: 'delivered',
    failed: 'failed',
    suppressed: 'suppressed',
} as const

export const DELIVERY_STATUS_TONE = {
    delivered: 'success',
    failed: 'destructive',
    suppressed: 'secondary',
} as const

export const DELIVERY_KIND_WORD = {
    alert: 'Alert',
    test: 'Test',
    suppressed: 'Suppressed',
} as const
