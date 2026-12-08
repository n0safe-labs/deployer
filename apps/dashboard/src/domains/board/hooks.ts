'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * The Board in one call (`GET /board`).
 *
 * The server composes releases and what needs a person, splits "rolling out"
 * from "just left", and names any source it could not read. It is a durable
 * snapshot: read when the page opens, after a write (a started release
 * invalidates the Board), or when the person asks for Refresh. A refetch keeps
 * the rows on screen instead of falling back to a skeleton.
 */
export function useBoard() {
    return useQuery({
        ...orpc.board.get.queryOptions(),
        placeholderData: keepPreviousData,
    })
}
