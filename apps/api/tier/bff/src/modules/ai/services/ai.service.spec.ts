import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { InboxIncidentDetail } from '@deployer/bff-contracts'
import type {
    IdentityAiSuggestionRow as AiSuggestionRow,
    IdentityAiUsageEventRow as AiUsageEventRow,
} from '@deployer/identity-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AttentionClientsPort } from '../../attention/attention.clients.port'
import { IncidentPostmortemRepository } from '../../inbox/repositories/incident-postmortem.repository'
import { IncidentRepository } from '../../inbox/repositories/incident.repository'
import { IncidentService } from '../../inbox/services/incident/incident.service'
import { ReleasesClientsPort } from '../../releases/releases.clients.port'
import { ReleasesService } from '../../releases/services/releases.service'
import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { AiEnvPort } from '../ai.ports'
import { AiTransport } from '../ai.transport'
import { AiControlRepository } from '../repositories/ai-control.repository'
import {
    AiSuggestionRepository,
    type NewAiSuggestion,
} from '../repositories/ai-suggestion.repository'
import {
    AiUsageRepository,
    type NewAiUsageEvent,
} from '../repositories/ai-usage.repository'

import { AiService } from './ai.service'

const ACTOR = 'user-1'
const SUGGESTION_ID = '55555555-5555-4555-8555-555555555555'
const INCIDENT_ID = 'service:11111111-1111-4111-8111-111111111111@1700000000000'

const INCIDENT_INPUT = {
    kind: 'incident_summary' as const,
    incidentId: INCIDENT_ID,
}

const FULL_ENV: Record<string, string> = {
    AI_PROVIDER: 'openai',
    AI_MODEL: 'gpt-test',
    AI_API_KEY: 'sk-test-key',
    AI_INPUT_PRICE_PER_1M_USD: '3',
    AI_OUTPUT_PRICE_PER_1M_USD: '15',
}

const OPENAI_OK = JSON.stringify({
    choices: [
        {
            message: { content: 'Restart the web service.' },
            finish_reason: 'stop',
        },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 50 },
})

function incident(): InboxIncidentDetail {
    return {
        incident: {
            id: INCIDENT_ID,
            key: 'service:11111111-1111-4111-8111-111111111111',
            resourceType: 'service',
            resourceId: '11111111-1111-4111-8111-111111111111',
            serviceId: '11111111-1111-4111-8111-111111111111',
            severity: 'blocking',
            state: 'open',
            title: 'Web is down',
            openedAt: '2026-12-13T09:00:00.000Z',
            closedAt: null,
            ownerId: null,
            acknowledgedAt: null,
            noteCount: 0,
            channelCount: 1,
            notifyCount: 1,
        },
        timeline: [],
        deliveries: [],
        verification: null,
        postmortem: null,
        notChecked: [],
        generatedAt: '2026-12-13T09:01:00.000Z',
    }
}

function suggestionRow(input: NewAiSuggestion): AiSuggestionRow {
    return {
        id: SUGGESTION_ID,
        ...input,
        createdAt: new Date('2026-12-13T12:00:00.000Z'),
    }
}

function usageRow(input: NewAiUsageEvent): AiUsageEventRow {
    return {
        id: '66666666-6666-4666-8666-666666666666',
        ...input,
        createdAt: new Date('2026-12-13T12:00:00.000Z'),
    }
}

type Harness = {
    readonly created: NewAiSuggestion[]
    readonly attempts: NewAiUsageEvent[]
    readonly transport: { post: ReturnType<typeof vi.fn> }
    readonly controls: {
        get: ReturnType<typeof vi.fn>
        set: ReturnType<typeof vi.fn>
    }
    readonly list: ReturnType<typeof vi.fn>
    readonly findForActor: ReturnType<typeof vi.fn>
}

function harness(
    overrides: {
        readonly controlRow?: unknown
        readonly response?: () => Effect.Effect<
            { status: number; bodyText: string },
            'network' | 'timeout'
        >
        readonly findForActor?: () => Effect.Effect<AiSuggestionRow | null>
    } = {}
): Harness {
    const created: NewAiSuggestion[] = []
    const attempts: NewAiUsageEvent[] = []
    return {
        created,
        attempts,
        transport: {
            post: vi.fn(
                overrides.response ??
                    (() => Effect.succeed({ status: 200, bodyText: OPENAI_OK }))
            ),
        },
        controls: {
            get: vi.fn(() => Effect.succeed(overrides.controlRow ?? null)),
            set: vi.fn(
                (write: {
                    enabled: boolean
                    reason: string | null
                    updatedBy: string
                }) =>
                    Effect.succeed({
                        id: 'global',
                        enabled: write.enabled,
                        reason: write.reason,
                        updatedBy: write.updatedBy,
                        updatedAt: new Date('2026-12-13T12:00:00.000Z'),
                    })
            ),
        },
        list: vi.fn(() => Effect.succeed({ rows: [], total: 0 })),
        findForActor: vi.fn(
            overrides.findForActor ?? (() => Effect.succeed(null))
        ),
    }
}

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    envValues: Record<string, string>,
    h: Harness
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(AiEnvPort, {
            get: (key: string) => envValues[key],
        } as never),
        Effect.provideService(AiControlRepository, h.controls as never),
        Effect.provideService(AiSuggestionRepository, {
            create: (input: NewAiSuggestion) => {
                h.created.push(input)
                return Effect.succeed(suggestionRow(input))
            },
            findForActor: h.findForActor,
            list: h.list,
        } as never),
        Effect.provideService(AiUsageRepository, {
            create: (input: NewAiUsageEvent) => {
                h.attempts.push(input)
                return Effect.succeed(usageRow(input))
            },
            window: () => Effect.succeed([]),
        } as never),
        Effect.provideService(AiTransport, h.transport as never),
        Effect.provideService(IncidentService, {
            get: () => Effect.succeed(incident()),
        } as never),
        Effect.provideService(IncidentRepository, {} as never),
        Effect.provideService(AttentionClientsPort, {} as never),
        Effect.provideService(IncidentPostmortemRepository, {} as never),
        Effect.provideService(ReleasesService, {} as never),
        Effect.provideService(ScreenReadService, {} as never),
        Effect.provideService(ReleasesClientsPort, {} as never),
        Effect.provideService(ServiceClients, {} as never),
        Effect.provideService(PlatformSecret, {
            get: () => Effect.succeed('platform-secret'),
            accepted: () => Effect.succeed([]),
        } as never)
    )
}

const service = new AiService.live()

async function failureOf<A, E>(
    effect: Effect.Effect<A, E>
): Promise<{ code: string }> {
    const error: unknown = await Effect.runPromise(Effect.flip(effect))
    if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
    ) {
        return { code: error.code }
    }
    throw new Error('expected an effect failure carrying a string code')
}

describe('the AI service refusal paths', () => {
    it('refuses ai_not_configured before any provider call and records the attempt', async () => {
        const h = harness()
        const error = await failureOf(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), {}, h)
        )
        expect(error.code).toBe('AI_NOT_CONFIGURED')
        expect(h.transport.post).not.toHaveBeenCalled()
        expect(h.created).toHaveLength(1)
        expect(h.created[0]?.status).toBe('refused')
        expect(h.created[0]?.refusalCode).toBe('ai_not_configured')
        expect(h.attempts[0]).toMatchObject({
            outcome: 'refused',
            refusalCode: 'ai_not_configured',
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
        })
    })

    it('refuses ai_disabled for AI_DISABLED=true before any provider call', async () => {
        const h = harness()
        const error = await failureOf(
            provide(
                service.suggest(ACTOR, INCIDENT_INPUT),
                { ...FULL_ENV, AI_DISABLED: 'true' },
                h
            )
        )
        expect(error.code).toBe('AI_DISABLED')
        expect(h.transport.post).not.toHaveBeenCalled()
        expect(h.created[0]?.refusalCode).toBe('ai_disabled')
    })

    it('refuses ai_disabled when the stored switch is off, with the operator reason', async () => {
        const h = harness({
            controlRow: {
                id: 'global',
                enabled: false,
                reason: 'Provider incident',
                updatedBy: 'admin-1',
                updatedAt: new Date('2026-12-13T09:00:00.000Z'),
            },
        })
        const error = await failureOf(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )
        expect(error.code).toBe('AI_DISABLED')
        expect(h.transport.post).not.toHaveBeenCalled()
        expect(h.created[0]?.status).toBe('refused')
    })

    it('refuses oversized input with a 400 before reading evidence', async () => {
        const h = harness()
        const error = await failureOf(
            provide(
                service.suggest(ACTOR, {
                    kind: 'failure_explanation',
                    logExcerpt: 'x',
                    question: 'x'.repeat(2_001),
                }),
                FULL_ENV,
                h
            )
        )
        expect(error.code).toBe('AI_INPUT_TOO_LARGE')
        expect(h.transport.post).not.toHaveBeenCalled()
        expect(h.created[0]?.refusalCode).toBe('ai_input_too_large')
    })
})

describe('the AI service send path', () => {
    it('persists the answer, the usage and the derived cost', async () => {
        const h = harness()
        const result = (await Effect.runPromise(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )) as {
            suggestion: string | null
            promptTokens: number | null
            costUsd: number | null
        }

        expect(h.transport.post).toHaveBeenCalledTimes(1)
        expect(result.suggestion).toBe('Restart the web service.')
        expect(h.created[0]).toMatchObject({
            status: 'succeeded',
            provider: 'openai',
            model: 'gpt-test',
            promptTokens: 100,
            completionTokens: 50,
            costUsd: 0.00105,
        })
        expect(h.created[0]?.evidence?.[0]?.label).toBe('Incident header')
        expect(h.attempts[0]).toMatchObject({
            outcome: 'succeeded',
            suggestionId: SUGGESTION_ID,
            inputTokens: 100,
            outputTokens: 50,
            costUsd: 0.00105,
        })
    })

    it('never invents a cost when usage is missing', async () => {
        const h = harness({
            response: () =>
                Effect.succeed({
                    status: 200,
                    bodyText: JSON.stringify({
                        choices: [
                            {
                                message: { content: 'No usage here.' },
                                finish_reason: 'stop',
                            },
                        ],
                    }),
                }),
        })
        await Effect.runPromise(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )
        expect(h.created[0]?.promptTokens).toBeNull()
        expect(h.created[0]?.costUsd).toBeNull()
    })

    it('records a failed attempt and reports ai_provider_failed on an HTTP error', async () => {
        const h = harness({
            response: () =>
                Effect.succeed({
                    status: 500,
                    bodyText: 'provider secret body',
                }),
        })
        const error = await failureOf(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )
        expect(error.code).toBe('AI_PROVIDER_FAILED')
        expect(h.created[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'provider_failed',
            costUsd: null,
        })
        expect(h.attempts[0]).toMatchObject({
            outcome: 'failed',
            inputTokens: null,
            costUsd: null,
        })
    })

    it('records a transport timeout and reports ai_provider_failed', async () => {
        const h = harness({ response: () => Effect.fail('timeout') })
        const error = await failureOf(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )
        expect(error.code).toBe('AI_PROVIDER_FAILED')
        expect(h.attempts[0]?.outcome).toBe('failed')
    })

    it('records a provider content-filter refusal as refused', async () => {
        const h = harness({
            response: () =>
                Effect.succeed({
                    status: 200,
                    bodyText: JSON.stringify({
                        choices: [
                            {
                                message: { content: '' },
                                finish_reason: 'content_filter',
                            },
                        ],
                    }),
                }),
        })
        const error = await failureOf(
            provide(service.suggest(ACTOR, INCIDENT_INPUT), FULL_ENV, h)
        )
        expect(error.code).toBe('AI_PROVIDER_FAILED')
        expect(h.created[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'provider_refusal',
        })
        expect(h.attempts[0]?.outcome).toBe('refused')
    })
})

describe('the AI service read paths', () => {
    it('scopes the suggestion list to the caller', async () => {
        const h = harness()
        await Effect.runPromise(
            provide(service.list(ACTOR, { limit: 20, offset: 0 }), FULL_ENV, h)
        )
        expect(h.list).toHaveBeenCalledWith(
            expect.objectContaining({ actorId: ACTOR, limit: 20, offset: 0 })
        )
    })

    it('answers NOT_FOUND for a suggestion the caller does not own', async () => {
        const h = harness()
        const error = await failureOf(
            provide(service.get(ACTOR, SUGGESTION_ID), FULL_ENV, h)
        )
        expect(error.code).toBe('NOT_FOUND')
    })

    it('reports the switch with the environment as a hard stop', async () => {
        const h = harness()
        const view = (await Effect.runPromise(
            provide(
                service.controlSet(ACTOR, { enabled: true }),
                { ...FULL_ENV, AI_DISABLED: 'true' },
                h
            )
        )) as {
            enabled: boolean
            storedEnabled: boolean
            updatedBy: string | null
        }
        expect(view.storedEnabled).toBe(true)
        expect(view.updatedBy).toBe(ACTOR)
        expect(view.enabled).toBe(false)
    })
})
