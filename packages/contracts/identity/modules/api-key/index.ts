import { oc } from '@orpc/contract'

import {
    apiKeyCreateContract,
    apiKeyListContract,
    apiKeyRenameContract,
    apiKeyRevokeContract,
    apiKeyRotateContract,
} from './crud'

/** The API-key namespace the identity service exposes (`AUTH-021`). */
export const apiKeyContract = oc.router({
    create: apiKeyCreateContract,
    list: apiKeyListContract,
    rename: apiKeyRenameContract,
    rotate: apiKeyRotateContract,
    revoke: apiKeyRevokeContract,
})

export type ApiKeyContract = typeof apiKeyContract

export * from './schema'
export * from './crud'
