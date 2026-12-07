import { existsSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../base/builder-strategy.interface'

/** Compose files Docker itself accepts, in Docker's own precedence order. */
const COMPOSE_CANDIDATES = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
] as const

/**
 * `docker_compose` — build every image declared in the compose file.
 *
 * Returns `image: null` on purpose: a compose project is addressed by PROJECT NAME at
 * runtime, not by a single tag. The old inline code did the same (`return null`), and
 * the caller interprets null as "defer to the compose runtime".
 *
 * ── KNOWN GAP, STATED HERE SO IT IS NOT MISTAKEN FOR WORKING ──────────────
 * Building is real (`docker compose build`). RUNNING is not: the compose runtime
 * runner delegates to the single-container runner, which falls back to `nginx:alpine`
 * when it has no image. `SwarmComposeRealizer` — the real compose→swarm
 * pipeline — is implemented and called by nothing. So a compose service currently
 * builds correctly and then runs the wrong artifact.
 */
export class DockerComposeBuilderStrategy implements BuilderStrategy {
    readonly builderType = 'docker_compose'

    constructor(private readonly engine: DockerEngineShape) {}

    isAvailable(): boolean {
        return true
    }

    unavailableReason(): string {
        return ''
    }

    build(
        context: BuilderStrategyContext
    ): ReturnType<BuilderStrategy['build']> {
        return Effect.gen({ self: this }, function* () {
            if (context.dockerfileName !== null) {
                return yield* new RuntimeInvalid({
                    reason: "Custom build/run commands cannot be combined with builder 'docker_compose' — the compose file already declares how each service is built",
                })
            }

            const configured = (context.composeFile ?? '').trim()
            if (configured !== '') {
                const normalized = path.posix.normalize(
                    configured.replace(/\\/g, '/')
                )
                if (
                    normalized.startsWith('/') ||
                    normalized === '..' ||
                    normalized.startsWith('../')
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `Compose file '${configured}' must be a relative path inside the repository`,
                    })
                }
            }
            const composeFile =
                configured !== ''
                    ? configured
                    : COMPOSE_CANDIDATES.find((candidate) =>
                          existsSync(
                              path.join(context.buildContextPath, candidate)
                          )
                      )
            if (composeFile === undefined) {
                return yield* new RuntimeInvalid({
                    reason: "Builder 'docker_compose' requires a compose file in the source context",
                })
            }
            if (!existsSync(path.join(context.buildContextPath, composeFile))) {
                return yield* new RuntimeInvalid({
                    reason: `Compose file '${composeFile}' was not found in the source context`,
                })
            }

            // FEAT-044: compose builds are deliberately LOCAL. `docker compose build`
            // runs a CLI on this host against this host's daemon; there is no
            // remote-compose implementation, so the build server is not used and
            // `context.engine` is never passed to this strategy.
            yield* this.engine.build.compose(context.buildContextPath, {
                composeFileName: composeFile,
                projectName: `deployer-${context.deploymentId.slice(0, 12)}`,
                ...(context.composeProfiles === undefined ||
                context.composeProfiles.length === 0
                    ? {}
                    : { profiles: [...context.composeProfiles] }),
            })

            return { image: null }
        })
    }
}
