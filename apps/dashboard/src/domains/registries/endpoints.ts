'use client'

import { orpc } from '@/lib/orpc'

/** Flat aliases for every `registries.*` procedure the registries screens call. */
export const registriesEndpoints = {
    list: orpc.registries.list,
    check: orpc.registries.check,
    create: orpc.registries.create,
    update: orpc.registries.update,
    remove: orpc.registries.remove,
    dependants: orpc.registries.dependants,
    embeddedStatus: orpc.registries.embeddedStatus,
    embeddedEnable: orpc.registries.embeddedEnable,
    embeddedDisable: orpc.registries.embeddedDisable,
    embeddedRotate: orpc.registries.embeddedRotate,
    embeddedTest: orpc.registries.embeddedTest,
    repositories: orpc.registries.repositories,
    tags: orpc.registries.tags,
    manifest: orpc.registries.manifest,
} as const

export type RegistriesEndpoints = typeof registriesEndpoints

/** Flat aliases for every `registryMutations.*` procedure the management sheet calls. */
export const registryMutationsEndpoints = {
    listTags: orpc.registryMutations.listTags,
    listManifests: orpc.registryMutations.listManifests,
    getManifest: orpc.registryMutations.getManifest,
    deleteTag: orpc.registryMutations.deleteTag,
    deleteManifest: orpc.registryMutations.deleteManifest,
    retag: orpc.registryMutations.retag,
    copy: orpc.registryMutations.copy,
    listOperations: orpc.registryMutations.listOperations,
    getOperation: orpc.registryMutations.getOperation,
    listPolicies: orpc.registryMutations.listPolicies,
    createPolicy: orpc.registryMutations.createPolicy,
    updatePolicy: orpc.registryMutations.updatePolicy,
    deletePolicy: orpc.registryMutations.deletePolicy,
} as const

export type RegistryMutationsEndpoints = typeof registryMutationsEndpoints
