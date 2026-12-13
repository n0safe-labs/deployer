import { OFFLINE_READ_ONLY_MESSAGE } from '@/lib/offline/policy'

import type { AiSuggestion } from './types'

/**
 * The assistant's vocabulary in the operator's words.
 *
 * The values are the contract's: `incident_summary`, `failure_explanation`,
 * `runbook_step`. A label is presentation only; the URL keeps the contract value.
 */
export const AI_KINDS = [
    { value: 'incident_summary', label: 'Incident summary' },
    { value: 'failure_explanation', label: 'Failure explanation' },
    { value: 'runbook_step', label: 'Runbook step' },
] as const

export type AiKind = (typeof AI_KINDS)[number]['value']
export const AI_KIND_VALUES = AI_KINDS.map((kind) => kind.value)

export function aiKindLabel(kind: string): string {
    return AI_KINDS.find((entry) => entry.value === kind)?.label ?? kind
}

/** Narrow an untrusted control value to a contract kind, without a cast. */
export function isAiKind(value: string): value is AiKind {
    return AI_KINDS.some((entry) => entry.value === value)
}

/** A suggestion's lifecycle as a word and a tone. Colour never carries it alone. */
export function suggestionStatusMark(status: AiSuggestion['status']): {
    tone: 'live' | 'motion' | 'fault' | 'idle'
    word: string
} {
    return status === 'succeeded'
        ? { tone: 'live', word: 'Answer recorded' }
        : status === 'refused'
          ? { tone: 'idle', word: 'Refused' }
          : { tone: 'fault', word: 'Failed' }
}

/** The refusal codes the screen knows, plus the provider's own vocabulary. */
const REFUSAL_COPY: Record<string, { title: string; body: string }> = {
    ai_not_configured: {
        title: 'AI is not configured',
        body: 'No provider and model are configured on this platform, so no suggestion can be produced. An administrator has to configure one; nothing was sent.',
    },
    ai_disabled: {
        title: 'AI is disabled by the kill switch',
        body: 'The platform administrator turned the assistant off. No provider was called and nothing was charged.',
    },
    ai_provider_failed: {
        title: 'The provider did not answer',
        body: 'The configured provider failed or timed out. The request is recorded; retry when the provider is reachable.',
    },
    provider_failed: {
        title: 'The provider did not answer',
        body: 'The configured provider failed or timed out. The request is recorded; retry when the provider is reachable.',
    },
    provider_refusal: {
        title: 'The provider refused the request',
        body: 'The model declined to answer this input. Nothing was applied and no suggestion is shown.',
    },
    ai_input_too_large: {
        title: 'The question was too large',
        body: 'Shorten the question or the log excerpt and ask again. Nothing was sent to the provider.',
    },
    offline_read_only: {
        title: 'Offline — read-only',
        body: OFFLINE_READ_ONLY_MESSAGE,
    },
}

export function aiRefusalCopy(code: string | null | undefined): {
    title: string
    body: string
} {
    return (
        REFUSAL_COPY[code ?? ''] ?? {
            title: 'No suggestion was produced',
            body: 'The assistant did not return an answer. The request is recorded with its refusal code.',
        }
    )
}

/** The typed refusal a failed mutation carried, or null for an untyped failure. */
export function aiRefusalFromError(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null
    const record = error as {
        code?: unknown
        message?: unknown
        data?: { code?: unknown; reason?: unknown } | null
    }
    const rawCode =
        typeof record.code === 'string'
            ? record.code
            : typeof record.data?.code === 'string'
              ? record.data.code
              : ''
    const code = rawCode.toLowerCase()
    const reason =
        typeof record.data?.reason === 'string'
            ? record.data.reason.toLowerCase()
            : ''
    const message =
        typeof record.message === 'string' ? record.message.toLowerCase() : ''
    for (const candidate of Object.keys(REFUSAL_COPY)) {
        if (
            code === candidate ||
            reason === candidate ||
            message.includes(candidate)
        ) {
            return candidate
        }
    }
    return null
}

/**
 * A token count. `null` means the provider reported no usage, so the only
 * truthful word is "Not recorded" — never 0.
 */
export function tokenText(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return 'Not recorded'
    }
    return new Intl.NumberFormat('en-US').format(value)
}

/**
 * A USD cost. `null` means either the tokens or the price were unknown: "Not
 * recorded", never "$0.00". A real zero (a free local model) still renders as $0.
 */
export function costText(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return 'Not recorded'
    }
    if (value === 0) return '$0'
    return `$${value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`
}

/** A request reference in one sentence, so the screen and the URL say the same thing. */
export function referenceWords(reference: {
    incidentId?: string
    releaseId?: string
}): string {
    if (reference.incidentId !== undefined && reference.incidentId !== '') {
        return 'this incident'
    }
    if (reference.releaseId !== undefined && reference.releaseId !== '') {
        return 'this deployment'
    }
    return 'no reference'
}
