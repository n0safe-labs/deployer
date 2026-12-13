'use client'

import { orpc } from '@/lib/orpc'

/**
 * The builds oRPC procedures, flat by operation.
 *
 * `logStream` is the live SSE tail the stream hook subscribes to; its
 * mechanism stays in `stream-hooks.ts`, only the client call goes through
 * here. `projectsList` is the registry panel's project picker source
 * (cross-domain read); registry writes never invalidate it.
 */
export const buildsEndpoints = {
    attempts: orpc.builds.attempts,
    attempt: orpc.builds.attempt,
    logs: orpc.builds.logs,
    logStream: orpc.builds.logStream,
    artifacts: orpc.builds.artifacts,
    artifact: orpc.builds.artifact,
    capabilities: orpc.builds.capabilities,
    registryCredentials: orpc.builds.registryCredentials,
    registryImages: orpc.builds.registryImages,
    registryImage: orpc.builds.registryImage,
    vulnerabilities: orpc.builds.vulnerabilities,
    saveRegistryCredential: orpc.builds.saveRegistryCredential,
    removeRegistryCredential: orpc.builds.removeRegistryCredential,
    deleteRegistryTag: orpc.builds.deleteRegistryTag,
    registryGc: orpc.builds.registryGc,
    projectsList: orpc.projects.list,
} as const

export type BuildsEndpoints = typeof buildsEndpoints
