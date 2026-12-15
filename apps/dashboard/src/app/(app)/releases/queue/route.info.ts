import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'ReleasesQueue',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        reason: z
            .enum([
                'any',
                'max_attempts_exceeded',
                'non_retryable_error',
                'manual_dead_letter',
                'expired',
                'poison_payload',
            ])
            .optional(),
        type: z
            .enum([
                'any',
                'deploy',
                'rollback',
                'retry',
                'reconcile',
                'cleanup',
            ])
            .optional(),
        offset: z.number().int().optional(),
    }),
}
