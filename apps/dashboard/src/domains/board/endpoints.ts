'use client'

import { orpc } from '@/lib/orpc'

/** The Board's oRPC procedure (`GET /board`). */
export const boardEndpoints = {
    get: orpc.board.get,
} as const

export type BoardEndpoints = typeof boardEndpoints
