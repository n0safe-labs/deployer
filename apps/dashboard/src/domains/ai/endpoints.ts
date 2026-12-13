'use client'

import { orpc } from '@/lib/orpc'

/** The AI namespace's oRPC procedures, flat by operation. */
export const aiEndpoints = {
    status: orpc.ai.status,
    usage: orpc.ai.usage,
    suggestions: orpc.ai.suggestions,
    suggest: orpc.ai.suggest,
    controlSet: orpc.ai.controlSet,
} as const

export type AiEndpoints = typeof aiEndpoints
