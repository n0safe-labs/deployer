/**
 * Converge this node's doors to the plan — idempotent, one pass per tick.
 *
 * A door is only ever recreated when its HASH changes (image, network, bind address, port or config), so a steady tick
 * touches nothing and a live connection through the door is never cut by a no-op reconcile. Containers not labelled as
 * doors are never removed: a foreign container squatting a door's name is reported, not destroyed.
 */

import { Context, Effect } from 'effect'

import { nodeAgentLog } from '@/observability/log'

import {
    type ContainerSummary,
    DockerEngine,
    type DockerEngineShape,
} from '../docker-engine/docker-engine'
import { type DoorPlan, doorContainerSpec, planDoors } from '../door-config/door-config'
import {
    DOOR_HASH_LABEL,
    DOOR_LABEL,
    type AgentDoorView,
    type DoorLane,
    type NodeDoorsSetting,
    doorContainerName,
} from '../doors.types'

const message = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const CAUSE_LIMIT = 300

const boundedCause = (error: unknown): string =>
    message(error).replace(/\s+/g, ' ').trim().slice(0, CAUSE_LIMIT)

/** Last logged state per door, so a steady pass or a repeated failure/wait stays quiet. */
const doorLogState = new Map<string, string>()

/** Reset module-level dedupe state between specs. */
export const resetDoorConvergerLogState = (): void => {
    doorLogState.clear()
}

const logDoorState = (
    name: string,
    stateKey: string,
    level: 'info' | 'warn',
    logMessage: string,
    force = false
): void => {
    if (!force && doorLogState.get(name) === stateKey) return
    doorLogState.set(name, stateKey)
    if (level === 'warn') nodeAgentLog.warn(logMessage)
    else nodeAgentLog.info(logMessage)
}

const view = (
    plan: DoorPlan,
    state: AgentDoorView['state'],
    detail: string | null
): AgentDoorView => ({
    lane: plan.lane,
    container: plan.name,
    bindAddress: plan.bindAddress,
    port: plan.port,
    state,
    detail,
})

/**
 * Whether a door whose hash matches is still WIRED as planned.
 *
 * The hash covers what the door was built from, not what the engine did with it since. A door that outlived its
 * network (the swarm was reset, the overlay removed) keeps running with NO network and NO published port: nothing
 * listens on the host, every request through the ingress fails, and — because the hash still matches — it was left
 * alone forever. Such a door is recreated. A stopped door is only restarted, as before.
 */
const isIntact = (existing: ContainerSummary, plan: DoorPlan): boolean => {
    if (!existing.running) return true
    return (
        existing.networks.includes(plan.network) &&
        existing.publishedPorts.includes(`${String(plan.port)}/tcp`)
    )
}

const convergeDoor = (
    engine: DockerEngineShape,
    plan: DoorPlan
): Effect.Effect<AgentDoorView> =>
    Effect.gen(function* () {
        const previous = doorLogState.get(plan.name)
        const existing = yield* engine.inspectContainer(plan.name)
        if (existing !== null && existing.labels[DOOR_LABEL] === undefined) {
            const detail = `a container named ${plan.name} exists and is not a door; remove it to let the agent take over`
            logDoorState(
                plan.name,
                `foreign:${existing.id}`,
                'warn',
                `Door ${plan.name} failed: ${detail}`
            )
            return view(plan, 'failed', detail)
        }
        if (
            existing !== null &&
            existing.labels[DOOR_HASH_LABEL] === plan.hash &&
            isIntact(existing, plan)
        ) {
            const recovered = previous !== undefined && previous !== 'running'
            if (!existing.running) {
                yield* engine.startContainer(existing.id)
                logDoorState(
                    plan.name,
                    'running',
                    'info',
                    recovered
                        ? `Door ${plan.name} recovered and is running at ${plan.bindAddress}:${String(plan.port)}`
                        : `Door ${plan.name} started at ${plan.bindAddress}:${String(plan.port)}`,
                    true
                )
                return view(plan, 'running', null)
            }
            logDoorState(
                plan.name,
                'running',
                'info',
                recovered
                    ? `Door ${plan.name} recovered and is running at ${plan.bindAddress}:${String(plan.port)}`
                    : `Door ${plan.name} is running at ${plan.bindAddress}:${String(plan.port)}`
            )
            return view(plan, 'running', null)
        }

        if (!(yield* engine.networkExists(plan.network))) {
            // The overlay is created by the API's ingress supervisor; until it exists on this node there is no Traefik
            // to forward to.
            const detail = `network ${plan.network} is not present on this node yet`
            logDoorState(
                plan.name,
                `network-missing:${plan.network}`,
                'info',
                `Door ${plan.name} waiting: ${detail}`
            )
            return view(plan, 'absent', detail)
        }

        // Never START a door onto a port something else holds. The start fails AFTER the container joined the overlay,
        // and the engine's cleanup of that half-joined endpoint leaves the overlay's peer state corrupt: during setup
        // the bootstrap ingress holds the loopback entry port, so retrying every tick cut every other container off the
        // platform network ("no route to host" between traefik, the API and postgres). Wait for the holder to go
        // instead; the next tick re-checks.
        const holder = yield* engine.findPortHolder(plan.bindAddress, plan.port)
        if (holder !== null && holder !== plan.name) {
            const detail = `${plan.bindAddress}:${String(plan.port)} is held by ${holder}; waiting for it to release the port`
            logDoorState(
                plan.name,
                `port-held:${holder}:${plan.bindAddress}:${String(plan.port)}`,
                'info',
                `Door ${plan.name} waiting: ${detail}`
            )
            return view(plan, 'absent', detail)
        }

        if (!(yield* engine.imageExists(plan.image)))
            yield* engine.pullImage(plan.image)
        if (existing !== null) yield* engine.removeContainer(existing.id)

        const id = yield* engine.createContainer(
            plan.name,
            doorContainerSpec(plan)
        )
        yield* engine.startContainer(id).pipe(
            Effect.catchTag('DockerEngineError', (error) =>
                // A container that cannot bind its port must not linger and squat the name with a stale hash; the next
                // tick retries from scratch. A cleanup failure is still logged before the start error is re-failed.
                engine.removeContainer(id).pipe(
                    Effect.catchTag('DockerEngineError', (cleanupError) =>
                        Effect.sync(() => {
                            const detail = boundedCause(cleanupError)
                            logDoorState(
                                plan.name,
                                `cleanup-failed:${detail}`,
                                'warn',
                                `Door ${plan.name} cleanup after failed start failed: ${detail}`
                            )
                        })
                    ),
                    Effect.andThen(Effect.fail(error))
                )
            )
        )
        const recovered = previous !== undefined && previous !== 'running'
        let logMessage: string
        if (recovered) {
            logMessage = `Door ${plan.name} recovered and is running at ${plan.bindAddress}:${String(plan.port)}`
        } else if (existing === null) {
            logMessage = `Door ${plan.name} created at ${plan.bindAddress}:${String(plan.port)}`
        } else {
            logMessage = `Door ${plan.name} recreated at ${plan.bindAddress}:${String(plan.port)}`
        }
        logDoorState(plan.name, 'running', 'info', logMessage, true)
        return view(plan, 'running', null)
    }).pipe(
        Effect.catchTag('DockerEngineError', (error) => {
            const detail = message(error)
            const logDetail = boundedCause(error)
            logDoorState(
                plan.name,
                `failed:${logDetail}`,
                'warn',
                `Door ${plan.name} failed: ${logDetail}`
            )
            return Effect.succeed(view(plan, 'failed', detail))
        })
    )

const removeDoor = (
    engine: DockerEngineShape,
    name: string,
    lane: DoorLane
): Effect.Effect<void> =>
    Effect.gen(function* () {
        const existing = yield* engine.inspectContainer(name).pipe(
            Effect.catchTag('DockerEngineError', (error) => {
                const detail = boundedCause(error)
                logDoorState(
                    name,
                    `remove-inspect-failed:${detail}`,
                    'warn',
                    `Door ${name} removal failed: could not inspect container: ${detail}`
                )
                return Effect.succeed(null)
            })
        )
        if (existing?.labels[DOOR_LABEL] !== lane) return
        yield* engine.removeContainer(existing.id).pipe(
            Effect.tap(() =>
                Effect.sync(() => {
                    logDoorState(
                        name,
                        'removed',
                        'info',
                        `Removed door ${name} (lane ${lane} disabled)`,
                        true
                    )
                })
            ),
            Effect.catchTag('DockerEngineError', (error) => {
                const detail = boundedCause(error)
                logDoorState(
                    name,
                    `remove-failed:${detail}`,
                    'warn',
                    `Door ${name} removal failed: ${detail}`
                )
                return Effect.void
            })
        )
    })

export type DoorConvergerShape = {
    readonly converge: (
        setting: NodeDoorsSetting | null,
        meshAddress: string | null,
        lanAddress: string | null
    ) => Effect.Effect<AgentDoorView[], never, DockerEngine>
}

/** One pass over this node's doors; a failure is reported per door, never thrown. */
export class DoorConverger extends Context.Service<
    DoorConverger,
    DoorConvergerShape
>()('node-agent/DoorConverger') {
    static readonly live = class DoorConvergerImpl implements DoorConvergerShape {
        converge(
            setting: NodeDoorsSetting | null,
            meshAddress: string | null,
            lanAddress: string | null
        ) {
            return Effect.gen(function* () {
                const views: AgentDoorView[] = []
                // No plan yet (the API has not published one): leave the node exactly as it is.
                if (setting === null) return views

                const engine = yield* DockerEngine
                const { desired, absent } = planDoors(
                    setting,
                    meshAddress,
                    lanAddress
                )
                for (const plan of desired)
                    views.push(yield* convergeDoor(engine, plan))
                for (const lane of absent)
                    yield* removeDoor(
                        engine,
                        doorContainerName(setting.namePrefix, lane),
                        lane
                    )
                return views
            })
        }
    }
}
