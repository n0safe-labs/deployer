import { ORPCError } from '@orpc/client'

import {
    aiDisabledCode,
    aiInputTooLargeCode,
    aiNotConfiguredCode,
    aiProviderFailedCode,
    type AiRefusalPayload,
} from '@deployer/bff-contracts/modules/ai'

import type { AiTransportFailure } from './ai.transport'

/**
 * The four typed refusals, constructed to match the contract triple exactly.
 *
 * ── WHY NOT A `domainError` CLASS ─────────────────────────────────────────
 * The platform's `domainError` mechanism maps by KIND (`not_found`, `conflict`,
 * …), which collapses every AI refusal into a standard code a client cannot
 * tell apart ("the switch is off" vs "the provider failed"). The fleet's
 * `NODE_SCOPE_UNSUPPORTED` precedent is the alternative: a custom code declared
 * on the contract and thrown as an `ORPCError`, which the request boundary
 * passes through unchanged (it preserves ORPCError failures).
 *
 * ── WHY THE MESSAGE NEVER CONTAINS ENV VALUES ────────────────────────────
 * A configuration problem is named by KEY ("AI_MODEL is required"), not by
 * value. The only free text is the detail, which is a closed machine vocabulary
 * (`http_502`, `timeout`, `provider_refusal`).
 */

const MAX_DETAIL = 200

function refusal(
    code: string,
    status: number,
    message: string,
    payload: AiRefusalPayload
): ORPCError<string, AiRefusalPayload> {
    // `status` is declared on the contract, not by `ORPCError`'s options in
    // this version (the `node-scope.ts` precedent). It stays in the options
    // object — assigned first, so it is not an excess property — because the
    // thrown error mirrors the contract triple and the payload carries the
    // same statusCode for clients that read `data`.
    const options = { status, message, data: payload }
    return new ORPCError(code, options)
}

function safeDetail(detail: string | undefined): string | undefined {
    if (detail === undefined) return undefined
    return detail.slice(0, MAX_DETAIL)
}

function payloadOf(
    code: string,
    status: number,
    message: string,
    reason: AiRefusalPayload['reason'],
    detail?: string
): AiRefusalPayload {
    const safe = safeDetail(detail)
    return {
        statusCode: status,
        code,
        message,
        orpcCode: code,
        reason,
        ...(safe === undefined ? {} : { detail: safe }),
    }
}

/** No provider/model/key: the feature is unavailable until an operator configures it. */
export function aiNotConfiguredError(
    problems: readonly string[]
): ORPCError<string, AiRefusalPayload> {
    const message =
        'The AI assistant is not configured on this platform. Configure a provider or use the manual runbook.'
    return refusal(
        aiNotConfiguredCode,
        424,
        message,
        payloadOf(
            aiNotConfiguredCode,
            424,
            message,
            'ai_not_configured',
            problems[0]
        )
    )
}

/**
 * The switch is off. `env` says whether the deployment-level stop is the reason,
 * so the screen can point at the right lever (an environment change or the
 * console switch).
 */
export function aiDisabledError(
    reason: string | null,
    envDisabled: boolean
): ORPCError<string, AiRefusalPayload> {
    const operatorReason = reason === null ? '' : reason.trim()
    let message = 'The AI assistant is switched off on this platform.'
    if (envDisabled) {
        message =
            'The AI assistant is disabled by AI_DISABLED=true on this deployment.'
    } else if (operatorReason !== '') {
        message = `The AI assistant is switched off: ${operatorReason}`
    }
    return refusal(
        aiDisabledCode,
        409,
        message,
        payloadOf(
            aiDisabledCode,
            409,
            message,
            'ai_disabled',
            envDisabled ? 'env_disabled' : 'control_disabled'
        )
    )
}

/** The request itself was larger than the server accepts after re-checking. */
export function aiInputTooLargeError(
    detail: string
): ORPCError<string, AiRefusalPayload> {
    const message =
        'The supplied question or log excerpt is too large. Shorten it and try again.'
    return refusal(
        aiInputTooLargeCode,
        400,
        message,
        payloadOf(
            aiInputTooLargeCode,
            400,
            message,
            'ai_input_too_large',
            detail
        )
    )
}

/**
 * The provider did not answer usefully. `detail` is a closed machine value, so
 * a client can branch without ever seeing the provider's body.
 */
export function aiProviderFailedError(
    detail:
        | 'http'
        | 'malformed'
        | 'empty'
        | 'refused'
        | AiTransportFailure
        | string,
    status: number | null
): ORPCError<string, AiRefusalPayload> {
    const message =
        detail === 'timeout'
            ? 'The AI provider did not answer before the timeout.'
            : 'The AI provider did not answer. The manual runbook is unaffected.'
    const safe = status === null ? detail : `${detail}:${String(status)}`
    return refusal(
        aiProviderFailedCode,
        502,
        message,
        payloadOf(
            aiProviderFailedCode,
            502,
            message,
            'ai_provider_failed',
            safe
        )
    )
}

export type AiRefusalError = ORPCError<string, AiRefusalPayload>
