import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY } from '../access-review.ports'

import { AccessReviewMailRepository } from './access-review-mail.repository'

async function withEnv(
    values: Readonly<Record<string, string | undefined>>,
    run: () => Promise<void>
) {
    const previous = new Map<string, string | undefined>()
    for (const key of Object.keys(values)) {
        previous.set(key, process.env[key])
        const next = values[key]
        if (next === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = next
    }
    try {
        await run()
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
    }
}

describe('AccessReviewMailRepository live SMTP adapter', () => {
    it('refuses with smtp_not_configured and a manual path when SMTP is absent', async () => {
        await withEnv(
            {
                SMTP_HOST: undefined,
                SMTP_FROM: undefined,
                SMTP_USER: undefined,
                SMTP_PASS: undefined,
            },
            async () => {
                const result = await Effect.runPromise(
                    new AccessReviewMailRepository.live().send({
                        to: ['admin@example.com'],
                        subject: 'Access review reminder',
                        text: 'body',
                    })
                )
                expect(result).toMatchObject({
                    delivered: false,
                    dependency: REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY,
                })
                if (!result.delivered) {
                    expect(result.reason).toContain(
                        REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY
                    )
                    expect(result.reason).toContain('manually')
                }
            }
        )
    })

    it('refuses recipients when no valid email exists without touching SMTP', async () => {
        await withEnv(
            {
                SMTP_HOST: undefined,
                SMTP_FROM: undefined,
                SMTP_USER: undefined,
                SMTP_PASS: undefined,
            },
            async () => {
                const result = await Effect.runPromise(
                    new AccessReviewMailRepository.live().send({
                        to: ['not-an-email'],
                        subject: 'Access review reminder',
                        text: 'body',
                    })
                )
                expect(result).toMatchObject({
                    delivered: false,
                    dependency: 'no_reviewer_recipients',
                })
            }
        )
    })
})
