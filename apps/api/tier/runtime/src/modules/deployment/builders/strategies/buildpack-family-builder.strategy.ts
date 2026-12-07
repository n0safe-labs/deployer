import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { findToolchain, runToolchain, type Toolchain } from './toolchain'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../base/builder-strategy.interface'

export type BuildpackFamilyKind = 'nixpacks' | 'buildpack' | 'railpack'

/**
 * The buildpack-family builders: `nixpacks`, `railpack`, `buildpack` (CNB).
 *
 * ── WHAT IS ACTUALLY TRUE ABOUT THESE THREE ───────────────────────────────
 * Each one now runs its REAL toolchain (`nixpacks build`, `railpack build`,
 * `pack build`), so a Node repo with no Dockerfile gets the plan the tool
 * detects — versions, install, build and start — instead of a hand-written
 * `FROM alpine` image that only ran a command.
 *
 * ── TWO PATHS, BOTH REAL ──────────────────────────────────────────────────
 * 1. No custom commands: the toolchain builds the image. Its absence from
 *    this node is reported by `isAvailable()`, with the install hint.
 * 2. Custom build/run commands: the caller generated a Dockerfile from them,
 *    so the toolchain is not needed; the Dockerfile is built with the previous
 *    image as cache source. That is why the registry lets a caller bypass the
 *    availability gate ONLY when it actually supplied a Dockerfile.
 */
export class BuildpackFamilyBuilderStrategy implements BuilderStrategy {
    constructor(
        readonly builderType: BuildpackFamilyKind,
        private readonly engine: DockerEngineShape,
        private readonly toolchain: Toolchain
    ) {}

    isAvailable(): boolean {
        return findToolchain(this.toolchain) !== null
    }

    unavailableReason(): string {
        return `'${this.builderType}' is not available on this node: ${this.toolchain.binary} is not installed — ${this.toolchain.installHint}. Supply build and run commands to use the generated-Dockerfile path instead.`
    }

    build(
        context: BuilderStrategyContext
    ): ReturnType<BuilderStrategy['build']> {
        return Effect.gen({ self: this }, function* () {
            // Present only when the operator supplied custom commands — the caller writes it
            // in `prepareCustomBuilderDockerfileIfNeeded`.
            //
            // FEAT-044: this is a generated-Dockerfile IMAGE build, so it may use
            // the remote engine. The toolchain path below does NOT: nixpacks/pack
            // is a local binary that drives the local daemon.
            if (context.dockerfileName !== null) {
                const engine = context.engine ?? this.engine
                yield* engine.build.image(
                    context.buildContextPath,
                    context.imageTag,
                    {
                        dockerfileName: context.dockerfileName,
                        ...(context.onProgressLine
                            ? { onProgressLine: context.onProgressLine }
                            : {}),
                        ...(context.cacheFrom && context.cacheFrom.length > 0
                            ? { cacheFrom: context.cacheFrom }
                            : {}),
                        ...(context.cacheTo && context.cacheTo.length > 0
                            ? { cacheTo: context.cacheTo }
                            : {}),
                        ...(context.registryConfig &&
                        Object.keys(context.registryConfig).length > 0
                            ? { registryConfig: context.registryConfig }
                            : {}),
                        ...(context.buildArgs
                            ? { buildArgs: context.buildArgs }
                            : {}),
                        ...(context.buildSecrets
                            ? { secrets: context.buildSecrets }
                            : {}),
                    }
                )
                return { image: context.imageTag }
            }

            // A toolchain build has no ARG/secret pass-through; refusing beats dropping a
            // secret the caller believes the build consumed.
            if (
                Object.keys(context.buildArgs ?? {}).length > 0 ||
                Object.keys(context.buildSecrets ?? {}).length > 0
            ) {
                return yield* new RuntimeInvalid({
                    reason: `build args and build secrets are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by '${this.builderType}'`,
                })
            }

            const binary = findToolchain(this.toolchain)
            if (binary === null) {
                return yield* new RuntimeInvalid({
                    reason: this.unavailableReason(),
                })
            }
            yield* runToolchain({
                toolchain: this.toolchain,
                binary,
                args: this.toolchain.buildArgs({
                    buildContextPath: context.buildContextPath,
                    imageTag: context.imageTag,
                }),
                onProgressLine: context.onProgressLine,
            })
            return { image: context.imageTag }
        })
    }
}
