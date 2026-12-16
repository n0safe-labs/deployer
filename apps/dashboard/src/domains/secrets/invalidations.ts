'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { platformSecretsEndpoints } from './endpoints'

const KEYS = () => [orpc.secretsProviders.platformSecrets.key()]

export const platformSecretsInvalidations = defineInvalidations(
    platformSecretsEndpoints,
    {
        create: KEYS,
        update: KEYS,
        rotate: KEYS,
        delete: KEYS,
    }
)
