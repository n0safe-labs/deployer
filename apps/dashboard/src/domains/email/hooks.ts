'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'

import type {
    EmailSettingsUpdate,
    EmailTestInput,
} from '@deployer/bff-contracts'

const EMAIL_KEY = ['email', 'settings'] as const

export function useEmailSettings() {
    return useQuery({
        queryKey: EMAIL_KEY,
        queryFn: () => orpcClient.email.status({}),
        refetchInterval: 30_000,
    })
}

export function useUpdateEmailSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: EmailSettingsUpdate) =>
            orpcClient.email.update(input),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: EMAIL_KEY }),
    })
}

export function useTestEmail() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: EmailTestInput) => orpcClient.email.test(input),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: EMAIL_KEY }),
    })
}
