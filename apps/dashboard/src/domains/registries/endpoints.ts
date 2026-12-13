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
