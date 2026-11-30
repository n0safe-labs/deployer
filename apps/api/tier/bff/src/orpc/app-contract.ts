import { bffContract } from '@deployer/bff-contracts'

/**
 * Everything bff publishes and serves.
 *
 * One router: the screen-shaped procedures in `@deployer/bff-contracts`. There is no
 * service surface to mount — the edge composes services behind screens and never
 * re-exports their namespaces. (The old BFF mounted 315 service procedures here, which
 * is why its contract could not be serialised and a dashboard could not be built on it.)
 */
export const appContract = bffContract

export type AppContract = typeof appContract
