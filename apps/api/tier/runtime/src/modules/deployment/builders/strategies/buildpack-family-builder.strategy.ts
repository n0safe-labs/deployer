import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { builderUnavailable } from '../builder-unavailable.error'

import {
    findToolchain,
    normalizeBuildPlatform,
    runToolchain,
    toolchainCacheRefusal,
    type Toolchain,
} from './toolchain/toolchain'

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
 *    this node is reported by `isAvailable()`, with the install hint, and a
 *    build asked to run without it fails with the typed `builder_unavailable`
 *    refusal — never a fake image. Platform, build-env (the service's build
 *    args) and cache requests are mapped to the flags in `toolchain.ts`;
 *    anything the tool cannot honour (secrets, a target stage, a cache
 *    direction with no usable flag) is refused with its reason, not dropped.
 * 2. Custom build/run commands: the caller generated a Dockerfile from them,
 *    so the toolchain is not needed; the Dockerfile is built with the previous
 *    image as cache source. That is why the registry lets a caller bypass the
 *    availability gate ONLY when it actually supplied a Dockerfile.
 */
export class BuildpackFamilyBuilderStrategy implements BuilderStrategy {
    constructor(
        readonly builderType: BuildpackFamilyKind,
        private readonly engine: DockerEngineShape,
        private readonly toolchain: Toolchain,
        /** The environment the binary probe reads; injected so a spec needs no real toolchain on PATH. */
        private readonly env: NodeJS.ProcessEnv = process.env
    ) {}

    isAvailable(): boolean {
        return findToolchain(this.toolchain, this.env) !== null
    }

    unavailableReason(): string {
        return `'${this.builderType}' is not available on this node: ${this.toolchain.binary} is not installed — ${this.toolchain.installHint}. Supply build and run commands to use the generated-Dockerfile path instead.`
    }

    toolName(): string {
        return this.toolchain.binary
    }

    installHint(): string {
        return this.toolchain.installHint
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
                        ...(context.platform
                            ? { platform: context.platform }
                            : {}),
                        ...(context.targetStage
                            ? { target: context.targetStage }
                            : {}),
                        ...(context.buildSecrets
                            ? { secrets: context.buildSecrets }
                            : {}),
                    }
                )
                return { image: context.imageTag }
            }

            // BuildKit secrets have no mount mechanism on a toolchain build, and
            // argv/env would leak them; refusing beats dropping a secret the
            // caller believes the build consumed.
            if (Object.keys(context.buildSecrets ?? {}).length > 0) {
                return yield* new RuntimeInvalid({
                    reason: `build secrets are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by '${this.builderType}': the '${this.toolchain.binary}' toolchain has no secret-mount mechanism, so the secret cannot be passed without leaking it through argv or the image`,
                })
            }
            if (
                context.targetStage !== undefined &&
                context.targetStage !== ''
            ) {
                return yield* new RuntimeInvalid({
                    reason: `target stage '${context.targetStage}' is only supported by the dockerfile builder, not by '${this.builderType}': the '${this.toolchain.binary}' toolchain generates a single-stage image and has no stage to target. Omit the target stage or use the dockerfile builder`,
                })
            }
            const platform =
                context.platform === undefined || context.platform === ''
                    ? undefined
                    : normalizeBuildPlatform(context.platform)
            if (platform === null) {
                return yield* new RuntimeInvalid({
                    reason: `platform '${context.platform ?? ''}' is not a valid target platform (expected os/arch[/variant], e.g. linux/arm64)`,
                })
            }
            const cacheRefusal = toolchainCacheRefusal(this.toolchain, {
                cacheFrom: context.cacheFrom,
                cacheTo: context.cacheTo,
            })
            if (cacheRefusal !== null) {
                return yield* new RuntimeInvalid({
                    reason: `${cacheRefusal} (builder '${this.builderType}')`,
                })
            }

            const binary = findToolchain(this.toolchain, this.env)
            if (binary === null) {
                return yield* builderUnavailable({
                    builderType: this.builderType,
                    tool: this.toolchain.binary,
                    installHint: this.toolchain.installHint,
                    reason: this.unavailableReason(),
                })
            }
            yield* runToolchain({
                toolchain: this.toolchain,
                binary,
                builderType: this.builderType,
                args: this.toolchain.buildArgs({
                    buildContextPath: context.buildContextPath,
                    imageTag: context.imageTag,
                    ...(platform === undefined ? {} : { platform }),
                    ...(context.buildArgs &&
                    Object.keys(context.buildArgs).length > 0
                        ? { buildEnv: context.buildArgs }
                        : {}),
                    ...(context.cacheFrom && context.cacheFrom.length > 0
                        ? { cacheFrom: context.cacheFrom }
                        : {}),
                    ...(context.cacheTo && context.cacheTo.length > 0
                        ? { cacheTo: context.cacheTo }
                        : {}),
                }),
                onProgressLine: context.onProgressLine,
                redactValues: Object.values(context.buildSecrets ?? {}),
            })
            return { image: context.imageTag }
        })
    }
}
