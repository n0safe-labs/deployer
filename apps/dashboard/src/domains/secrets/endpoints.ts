'use client'

import { orpc } from '@/lib/orpc'

/** Flat aliases for the platform named-secret procedures. */
export const platformSecretsEndpoints = {
    list: orpc.secretsProviders.platformSecrets.list,
    create: orpc.secretsProviders.platformSecrets.create,
    get: orpc.secretsProviders.platformSecrets.get,
    update: orpc.secretsProviders.platformSecrets.update,
    rotate: orpc.secretsProviders.platformSecrets.rotate,
    reveal: orpc.secretsProviders.platformSecrets.reveal,
    history: orpc.secretsProviders.platformSecrets.history,
    delete: orpc.secretsProviders.platformSecrets.delete,
} as const

export type PlatformSecretsEndpoints = typeof platformSecretsEndpoints
