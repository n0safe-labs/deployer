'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { Invitation } from '@deployer/identity-contracts'

import { invitationEndpoints } from './endpoints'

export type { Invitation }

const INVITATION_KEY = ['invitation', 'list'] as const

/** The ledger, optionally narrowed to one status. `pending` is the default the card cares about. */
export function useInvitations(status?: Invitation['status']) {
    return useQuery(
        invitationEndpoints.list.queryOptions({
            input: { query: status === undefined ? {} : { status } },
            staleTime: 10_000,
        })
    )
}

/** Issue a new invitation. The answer carries the token ONCE; nothing can read it back. */
export function useCreateInvitation() {
    const queryClient = useQueryClient()
    return useMutation(
        invitationEndpoints.create.mutationOptions({
            onSuccess: async () => {
                await queryClient.invalidateQueries({
                    queryKey: INVITATION_KEY,
                })
            },
        })
    )
}

/** Retire an unused invitation. Revoking twice, or one already used, is refused by the API. */
export function useRevokeInvitation() {
    const queryClient = useQueryClient()
    return useMutation(
        invitationEndpoints.revoke.mutationOptions({
            onSuccess: async () => {
                await queryClient.invalidateQueries({
                    queryKey: INVITATION_KEY,
                })
            },
        })
    )
}

/** Spend a token and create the account. Public: the hashed token is the credential. */
export function useAcceptInvitation() {
    return useMutation(invitationEndpoints.accept.mutationOptions({}))
}
