import { createAuthClientFactory } from '@deployer/auth/client'

import { getAuthBaseUrl } from '../api/api-url'

import { createSessionFetch } from './session-fetch'

// Explicit `ReturnType` annotation: the factory's inferred return type
// references internal builder types (RolesAsRoleObjects) that tsgo cannot
// serialize portably for an exported symbol (TS2883).
export const authClient: ReturnType<typeof createAuthClientFactory> =
    createAuthClientFactory({
        baseURL: getAuthBaseUrl(),
        fetchOptions: {
            credentials: 'include',
            // Every consumer of the auth client (the gate, Better Auth's
            // `useSession`, React Query) shares one coalesced, bounded
            // `get-session` request instead of each firing its own.
            customFetchImpl: createSessionFetch({
                fetchImpl: globalThis.fetch.bind(globalThis),
            }),
        },
    })
