import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    runbookContract,
    runbookSystemTriggerContract,
} from '@deployer/runtime-contracts/modules/automation'
import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    SYSTEM_ACTOR_HEADER,
    verifySystemActorClaim,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { InboundWebhookRunbookClient } from './inbound-webhook-runbook.client'

const SECRET = 'platform-secret-test'
const RUNBOOK_ID = '11111111-1111-4111-8111-111111111111'
const ORG = 'org-a'

function secretsOf(secret: string | null): PlatformSecretShape {
    return {
        get: () => Effect.succeed(secret),
        accepted: () => Effect.succeed(secret === null ? [] : [secret]),
    }
}

function setup(
    options: {
        readonly get?: (input: unknown) => Promise<unknown>
        readonly trigger?: (input: unknown) => Promise<unknown>
    } = {}
) {
    const headersFns: (() => Readonly<Record<string, string>>)[] = []
    const triggerCall = vi.fn(
        options.trigger ??
            (() =>
                Promise.resolve({
                    id: 'run-1',
                    status: 'queued',
                }))
    )
    const getCall = vi.fn(
        options.get ??
            (() =>
                Promise.resolve({
                    id: RUNBOOK_ID,
                    organizationId: ORG,
                    name: 'Deploy recovery',
                    enabled: true,
                    triggerKind: 'webhook',
                }))
    )
    const clientForWithHeaders = vi.fn(
        (
            _service: string,
            contract: unknown,
            headers: () => Readonly<Record<string, string>>
        ) => {
            headersFns.push(headers)
            if (contract === runbookSystemTriggerContract) return triggerCall
            if (contract === runbookContract) return { get: getCall }
            return {}
        }
    )
    const services = { clientForWithHeaders }
    const client = new InboundWebhookRunbookClient.live(
        services as never,
        secretsOf(SECRET)
    )
    return { client, clientForWithHeaders, headersFns, triggerCall, getCall }
}

describe('InboundWebhookRunbookClient', () => {
    it('inspects a runbook through the org-scoped runtime get with caller headers', async () => {
        const { client, getCall, headersFns } = setup()

        const result = await Effect.runPromise(
            client.inspectRunbook({ runbookId: RUNBOOK_ID })
        )

        expect(result).toEqual({
            ok: true,
            runbook: {
                id: RUNBOOK_ID,
                organizationId: ORG,
                name: 'Deploy recovery',
                enabled: true,
                triggerKind: 'webhook',
            },
        })
        expect(getCall).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
        })
        const headers = headersFns[0]?.() ?? {}
        expect(headers['x-organization-id']).toBeDefined()
    })

    it('maps a missing runbook and runtime failure to typed inspections', async () => {
        const notFound = new Error('Runbook not found') as Error & {
            status: number
            code: string
        }
        notFound.status = 404
        notFound.code = 'NOT_FOUND'
        const missing = setup({
            get: () => Promise.reject(notFound),
        })
        expect(
            await Effect.runPromise(
                missing.client.inspectRunbook({ runbookId: RUNBOOK_ID })
            )
        ).toMatchObject({ ok: false, code: 'runbook_missing' })

        const down = setup({
            get: () => Promise.reject(new Error('runtime unreachable')),
        })
        expect(
            await Effect.runPromise(
                down.client.inspectRunbook({ runbookId: RUNBOOK_ID })
            )
        ).toMatchObject({
            ok: false,
            code: 'runbook_unavailable',
            reason: 'runtime unreachable',
        })
    })

    it('signs a system actor claim and calls the webhook system trigger', async () => {
        const { client, triggerCall, headersFns } = setup()

        const result = await Effect.runPromise(
            client.triggerSystem({
                runbookId: RUNBOOK_ID,
                organizationId: ORG,
                dedupeKey: 'deploy:prod',
                reason: 'inbound deployment.failed',
                deliveryId: 'event-1',
            })
        )

        expect(result).toEqual({
            ok: true,
            run: { id: 'run-1', status: 'queued' },
        })
        expect(triggerCall).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
            body: {
                trigger: 'webhook',
                reason: 'inbound deployment.failed',
                dedupeKey: 'deploy:prod',
                organizationId: ORG,
            },
        })
        const token = headersFns[0]?.()[SYSTEM_ACTOR_HEADER] ?? ''
        expect(token).not.toBe('')
        expect(token).not.toContain(SECRET)
        expect(verifySystemActorClaim(token, SECRET, 'runtime')).toMatchObject({
            kind: 'system',
            source: 'bff-inbound-webhooks',
            deliveryId: 'event-1',
            aud: 'runtime',
        })
    })

    it('refuses without calling runtime when the platform secret is unavailable', async () => {
        const headersFns: unknown[] = []
        const trigger = vi.fn()
        const client = new InboundWebhookRunbookClient.live(
            {
                clientForWithHeaders: (
                    _service: string,
                    _contract: unknown,
                    headers: unknown
                ) => {
                    headersFns.push(headers)
                    return trigger
                },
            } as never,
            secretsOf(null)
        )

        const result = await Effect.runPromise(
            client.triggerSystem({
                runbookId: RUNBOOK_ID,
                organizationId: ORG,
                dedupeKey: 'event-1',
                reason: 'inbound event',
                deliveryId: 'event-1',
            })
        )

        expect(result).toMatchObject({
            ok: false,
            code: 'platform_secret_unavailable',
        })
        expect(headersFns).toEqual([])
        expect(trigger).not.toHaveBeenCalled()
    })

    it('maps runtime trigger refusals to typed failure codes', async () => {
        const conflict = (
            message: string
        ): Error & { status: number; code: string } => {
            const error = new Error(message) as Error & {
                status: number
                code: string
            }
            error.status = 409
            error.code = 'CONFLICT'
            return error
        }
        for (const [message, code] of [
            ["Runbook 'x' is disabled", 'runbook_disabled'],
            [
                "Runbook 'x' belongs to a different organization",
                'runbook_wrong_organization',
            ],
            [
                "Runbook 'x' is configured for 'alert' triggers, not 'webhook'",
                'runbook_invalid_trigger',
            ],
        ] as const) {
            const { client } = setup({
                trigger: () => Promise.reject(conflict(message)),
            })
            expect(
                await Effect.runPromise(
                    client.triggerSystem({
                        runbookId: RUNBOOK_ID,
                        organizationId: ORG,
                        dedupeKey: 'event-1',
                        reason: 'inbound event',
                        deliveryId: 'event-1',
                    })
                )
            ).toMatchObject({ ok: false, code })
        }

        const notFound = new Error('Runbook not found') as Error & {
            status: number
            code: string
        }
        notFound.status = 404
        notFound.code = 'NOT_FOUND'
        const missing = setup({ trigger: () => Promise.reject(notFound) })
        expect(
            await Effect.runPromise(
                missing.client.triggerSystem({
                    runbookId: RUNBOOK_ID,
                    organizationId: ORG,
                    dedupeKey: 'event-1',
                    reason: 'inbound event',
                    deliveryId: 'event-1',
                })
            )
        ).toMatchObject({ ok: false, code: 'runbook_missing' })

        const down = setup({
            trigger: () => Promise.reject(new Error('connect ECONNREFUSED')),
        })
        expect(
            await Effect.runPromise(
                down.client.triggerSystem({
                    runbookId: RUNBOOK_ID,
                    organizationId: ORG,
                    dedupeKey: 'event-1',
                    reason: 'inbound event',
                    deliveryId: 'event-1',
                })
            )
        ).toMatchObject({ ok: false, code: 'runtime_unavailable' })
    })
})
