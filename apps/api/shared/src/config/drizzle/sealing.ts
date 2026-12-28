import { validateRootSecret } from '@deployer/effect-infra'

import {
    derivePurposeKeyRing,
    type PurposeKeyRing,
} from '../../core/modules/node-state/purpose-keys'

/** The platform root ring as the legacy codecs need it: the generations that may still be opened. */
export type SealingRing = {
    readonly generation: number
    readonly value: string
    readonly previous: readonly {
        readonly generation: number
        readonly value: string
    }[]
}

/** Where the sealing root comes from, read at USE time: null means this node has no platform secret yet. */
export type RootSource = () => SealingRing | null

export const missingRootError = (): Error =>
    new Error(
        'Encryption root unavailable: this node has no platform secret yet (its node_config is not set up, or not read yet)'
    )

const validateRootRing = (ring: SealingRing): void => {
    for (const root of [
        ring.value,
        ...ring.previous.map((entry) => entry.value),
    ]) {
        const weak = validateRootSecret(root)
        if (weak !== undefined) throw new Error(weak)
    }
}

/**
 * Derive the `column` purpose ring from a root ring, refusing weak roots first. The one path app
 * column-key sources must use so root-derived keys keep the old `makeSyncSecretBox` validation.
 */
export function deriveColumnKeyRing(ring: SealingRing): PurposeKeyRing {
    validateRootRing(ring)
    return derivePurposeKeyRing(ring, 'column')
}

/** The slice of the environment an upgrade may import its old encryption root from. */
export type LegacyRootEnv = {
    readonly DEPLOYER_ROOT_SECRET?: string | undefined
    readonly AUTH_SECRET?: string | undefined
}

/**
 * The root an install used BEFORE the platform secret existed, if it was a usable one.
 *
 * shortcut: a one-time import so an upgraded install keeps reading what it already stored (and keeps its sessions valid):
 * the node adopts it as its platform secret the first time one is generated, instead of minting a new one that no existing
 * ciphertext opens under. Weak or placeholder values are NOT adopted (they would be refused as a root anyway). Delete once
 * no install predates the platform secret.
 */
export function legacyRootFrom(env: LegacyRootEnv): string | null {
    for (const candidate of [env.DEPLOYER_ROOT_SECRET, env.AUTH_SECRET]) {
        const value = candidate?.trim()
        if (
            value !== undefined &&
            value !== '' &&
            validateRootSecret(value) === undefined
        ) {
            return value
        }
    }
    return null
}
