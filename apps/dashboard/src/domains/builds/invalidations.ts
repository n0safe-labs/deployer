'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { buildsEndpoints, type BuildsEndpoints } from './endpoints'

/**
 * A saved credential changes what can be listed and which registry a build
 * may use: credentials, images and capabilities (the old registry-write
 * scope). Tag deletes and garbage collection only move the image listing.
 */
type RegistryWriteKeyFactories = Pick<
    { [K in keyof BuildsEndpoints]: () => QueryKey },
    'registryCredentials' | 'registryImages' | 'capabilities'
>

const registryWriteKeys = (keys: RegistryWriteKeyFactories): QueryKey[] => [
    keys.registryCredentials(),
    keys.registryImages(),
    keys.capabilities(),
]

type RegistryImageKeyFactories = Pick<
    { [K in keyof BuildsEndpoints]: () => QueryKey },
    'registryImages'
>

const registryImagesKeys = (keys: RegistryImageKeyFactories): QueryKey[] => [
    keys.registryImages(),
]

export const buildsInvalidations = defineInvalidations(buildsEndpoints, {
    saveRegistryCredential: ({ keys }) => registryWriteKeys(keys),
    removeRegistryCredential: ({ keys }) => registryWriteKeys(keys),
    deleteRegistryTag: ({ keys }) => registryImagesKeys(keys),
    registryGc: ({ keys }) => registryImagesKeys(keys),
})
