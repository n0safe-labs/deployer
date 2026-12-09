import { Context } from 'effect'

import type { ApiEnv } from '@deployer/env'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed orchestrator client the upgrade screen composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`effectFor`), and the module binds it to the single registry with `useExisting`.
 */
export class UpgradeClientsPort extends Context.Service<
    UpgradeClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/UpgradeClientsPort') {}

/**
 * The environment reads the update check needs.
 *
 * `DEPLOYER_RELEASE_VERSION` is the exact release the running image was built
 * for; the upgrade coordinator uses the same value to prove a replaced
 * orchestrator took effect. The journal's `currentVersion` is the version a run
 * started from, which is not the running version after a successful upgrade, so
 * the environment wins when it has an answer.
 */
export type UpgradeEnvPortShape = {
    readonly get: (key: keyof ApiEnv) => unknown
}

export class UpgradeEnvPort extends Context.Service<
    UpgradeEnvPort,
    UpgradeEnvPortShape
>()('bff/UpgradeEnvPort') {}

export type UpgradeSourceReadResult =
    | { readonly ok: true; readonly text: string }
    | { readonly ok: false; readonly reason: string }

/**
 * The release documents the update check may read.
 *
 * The URLs come from the API environment (`DEPLOYER_RELEASE_CHANNEL_INDEX_URLS`
 * first, then the single `DEPLOYER_RELEASE_MANIFEST_URL`), and the fetch is a
 * port so the screen's spec never touches the network. `now` is here for the
 * same reason: `checkedAt` must be deterministic in a test.
 */
export type UpgradeReleaseSourceShape = {
    readonly urls: readonly string[]
    readonly read: (url: string) => Promise<UpgradeSourceReadResult>
    readonly now: () => Date
}

export class UpgradeReleaseSourcePort extends Context.Service<
    UpgradeReleaseSourcePort,
    UpgradeReleaseSourceShape
>()('bff/UpgradeReleaseSourcePort') {}
