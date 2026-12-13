'use client'

import { orpc } from '@/lib/orpc'

/** Flat aliases for every `secretsProviders.*` procedure, under its actual op name. */
export const secretsProvidersEndpoints = {
    list: orpc.secretsProviders.list,
    status: orpc.secretsProviders.status,
    upsert: orpc.secretsProviders.upsert,
    delete: orpc.secretsProviders.delete,
    test: orpc.secretsProviders.test,
    rotate: orpc.secretsProviders.rotate,
    keys: orpc.secretsProviders.keys,
} as const

export type SecretsProvidersEndpoints = typeof secretsProvidersEndpoints
