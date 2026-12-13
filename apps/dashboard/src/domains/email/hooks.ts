'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useQuery } from '@/lib/query/tanstack'

import { emailEndpoints } from './endpoints'
import { emailInvalidations } from './invalidations'

export function useEmailSettings() {
    return useQuery({
        ...emailEndpoints.status.queryOptions({ input: {} }),
    })
}

export function useUpdateEmailSettings() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        emailEndpoints,
        emailInvalidations,
        qc
    )
    return useMutation(enhanced.update.mutationOptions?.({}))
}

export function useTestEmail() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        emailEndpoints,
        emailInvalidations,
        qc
    )
    return useMutation(enhanced.test.mutationOptions?.({}))
}
