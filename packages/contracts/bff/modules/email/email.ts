import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Email delivery settings for the platform notification channel.
 *
 * SMTP credentials come from the deployer's environment, never from this screen
 * and never from the database. What the screen can change is the non-secret part:
 * the recipient list and whether the channel is enabled. A test send uses the
 * same transport the dispatcher uses, so "it works" is evidence, not a flag.
 */

export const emailTransportSchema = z.object({
    host: z.string().nullable(),
    port: z.number().int().positive().nullable(),
    /** Implicit TLS from the first byte. */
    secure: z.boolean(),
    /** STARTTLS after EHLO. */
    starttls: z.boolean(),
    from: z.string().nullable(),
    replyTo: z.string().nullable(),
})
export type EmailTransport = z.output<typeof emailTransportSchema>

export const emailLastDeliverySchema = z.object({
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    at: z.iso.datetime(),
})
export type EmailLastDelivery = z.output<typeof emailLastDeliverySchema>

export const emailSettingsSchema = z.object({
    /** The SMTP transport is complete enough to attempt a send. */
    configured: z.boolean(),
    /** SMTP variables are present but invalid. */
    misconfigured: z.boolean(),
    /** A safe sentence; never contains a credential. */
    reason: z.string().nullable(),
    transport: emailTransportSchema.nullable(),
    /** The address new mail comes from, or null when unavailable. */
    from: z.string().nullable(),
    recipients: z.array(z.string()),
    enabled: z.boolean(),
    channelId: z.string().nullable(),
    lastDelivery: emailLastDeliverySchema.nullable(),
})
export type EmailSettings = z.output<typeof emailSettingsSchema>

export const emailSettingsUpdateSchema = z.object({
    recipients: z.array(z.string().trim().min(1).max(254)).max(50),
    enabled: z.boolean(),
})
export type EmailSettingsUpdate = z.output<typeof emailSettingsUpdateSchema>

export const emailTestInputSchema = z.object({
    /** Optional override; defaults to the stored recipients. */
    to: z.string().trim().min(1).max(254).optional(),
})
export type EmailTestInput = z.output<typeof emailTestInputSchema>

export const emailTestResultSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().int().positive().nullable(),
    message: z.string(),
})
export type EmailTestResult = z.output<typeof emailTestResultSchema>

const statusOps = standard.zod(emailSettingsSchema, 'emailSettings')
const updateOps = standard.zod(emailSettingsSchema, 'emailSettingsUpdate')
const testOps = standard.zod(emailTestResultSchema, 'emailTestResult')

export const emailStatusContract = statusOps
    .read()
    .path('/email')
    .input(z.object({}))
    .output(emailSettingsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const emailUpdateContract = updateOps
    .create()
    .path('/email')
    .input((b) => b.body(emailSettingsUpdateSchema))
    .output(emailSettingsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const emailTestContract = testOps
    .create()
    .path('/email/test')
    .input((b) => b.body(emailTestInputSchema))
    .output(emailTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const emailContract = oc.router({
    status: emailStatusContract,
    update: emailUpdateContract,
    test: emailTestContract,
})

export type EmailContract = typeof emailContract
