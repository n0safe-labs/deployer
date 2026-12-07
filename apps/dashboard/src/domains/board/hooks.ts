'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * The Board in one call (`GET /board`).
 *
 * The server composes releases and what needs a person, splits "rolling out"
 * from "just left", and names any source it could not read. Polled fast because
 * the Board's job is to show a rollout landing; a refetch keeps the rows on
 * screen instead of falling back to a skeleton.
 */
export function useBoard() {
    return useQuery({
        ...orpc.board.get.queryOptions(),
        refetchInterval: 5_000,
        placeholderData: keepPreviousData,
    })
}
