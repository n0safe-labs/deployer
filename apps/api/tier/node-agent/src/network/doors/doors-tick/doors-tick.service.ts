import { Context, Effect } from 'effect'

import { doorImageMismatch } from '@deployer/env'
import { primaryLanAddress } from '@deployer/node-agent-container'

import { nodeAgentLog } from '@/observability/log'

import { AgentStore, type AgentStoreError } from '../../../local/agent-store/agent-store'
import { OVERLAY_SELF_SECRET, parseOverlaySelf } from '../../overlay/overlay'

import { DoorConverger } from '../door-converger/door-converger'
import { DoorImage, parseNodeDoorsSetting } from '../doors.setting'
import {
    NODE_DOORS_SETTING_KEY,
    type AgentDoorView,
    type NodeDoorsSetting,
} from '../doors.types'

import type { DockerEngine } from '../docker-engine/docker-engine'

/**
 * Where a door may bind: the overlay address this node published, and the one LAN address a joiner-facing door can use.
 * Read per pass, not at boot: the overlay exists only after a WireGuard pass, and a LAN interface can appear later.
 */
export class DoorAddresses extends Context.Service<
    DoorAddresses,
    {
        readonly current: () => Effect.Effect<
            {
                readonly meshAddress: string | null
                readonly lanAddress: string | null
            },
            AgentStoreError,
            AgentStore
        >
    }
>()('node-agent/DoorAddresses') {
    static readonly live = class DoorAddressesImpl {
        current = () =>
            Effect.gen(function* () {
                const store = yield* AgentStore
                const overlay = parseOverlaySelf(
                    yield* store
                        .secret(OVERLAY_SELF_SECRET)
                        .pipe(Effect.catch(() => Effect.succeed(undefined)))
                )
                return {
                    meshAddress: overlay?.meshAddress ?? null,
                    lanAddress: primaryLanAddress(),
                }
            })
    }
}

export type DoorsTickShape = {
    /** One pass: read `node.doors`, validate it, converge. No setting is the normal first state, not a fault. */
    readonly convergeOnce: () => Effect.Effect<
        readonly AgentDoorView[],
        AgentStoreError,
        AgentStore | DoorConverger | DoorAddresses | DoorImage | DockerEngine
    >
}

/** Last logged refusal/malformed setting, so one refused setting is logged once and not on every pass. */
let refusedImage: { readonly image: string; readonly mismatch: string } | null =
    null
let malformedSetting: { readonly raw: string; readonly error: string } | null =
    null

/** Reset module-level dedupe state between specs. */
export const resetDoorsTickLogState = (): void => {
    refusedImage = null
    malformedSetting = null
}

/**
 * One door pass per tick, driven by the roster setting the API publishes.
 *
 * A malformed setting is reported once while it stays the same and the node is left exactly as it is: a half-valid plan
 * applied to the host would take the ingress down, which is worse than converging nothing. A setting that asks for an
 * image other than the deployment's is refused the same way: the image is the deployment's decision, and a setting that
 * names one is a setting trying to run code of its own choosing.
 */
export class DoorsTick extends Context.Service<DoorsTick, DoorsTickShape>()(
    'node-agent/DoorsTick'
) {
    static readonly live = class DoorsTickImpl implements DoorsTickShape {
        convergeOnce = () =>
            Effect.gen(function* () {
                const store = yield* AgentStore
                const converger = yield* DoorConverger
                const pinned = yield* DoorImage

                const raw = yield* store.setting(NODE_DOORS_SETTING_KEY)
                const { setting, error } = parseNodeDoorsSetting(raw)
                if (error !== null) {
                    if (
                        raw !== undefined &&
                        (malformedSetting === null ||
                            malformedSetting.raw !== raw ||
                            malformedSetting.error !== error)
                    ) {
                        malformedSetting = { raw, error }
                        nodeAgentLog.warn(
                            `ignoring malformed ${NODE_DOORS_SETTING_KEY}: ${error}`
                        )
                    }
                } else {
                    malformedSetting = null
                }
                if (setting === null) return []

                // The setting names the image it wants; only the deployment's pin may run. A digest is compared as a
                // digest, so a setting that appends or drops one is refused even when the tag reads the same.
                const mismatch = doorImageMismatch(pinned.image, setting.image)
                if (mismatch !== null) {
                    if (
                        refusedImage === null ||
                        refusedImage.image !== setting.image ||
                        refusedImage.mismatch !== mismatch
                    ) {
                        refusedImage = { image: setting.image, mismatch }
                        nodeAgentLog.warn(
                            `refusing ${NODE_DOORS_SETTING_KEY}: ${mismatch}`
                        )
                    }
                    return []
                }
                refusedImage = null

                const addresses = yield* DoorAddresses
                const { meshAddress, lanAddress } = yield* addresses.current()

                return yield* converger.converge(
                    setting satisfies NodeDoorsSetting,
                    meshAddress,
                    lanAddress
                )
            })
    }
}
