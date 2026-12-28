/**
 * Type-only pinned entry (`@deployer/shared/auth`). The legacy eager `drizzle.mock` auth
 * instance was removed: construct Better Auth through `createBetterAuth` + `awaitableAuthDatabase`.
 */
export type { Auth } from './config/auth/auth'
