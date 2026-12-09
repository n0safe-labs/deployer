import { existsSync, readFileSync } from 'node:fs'
import { stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Context, Duration, Effect } from 'effect'

import type {
    DeploymentBuilderKind,
    DeploymentSourceCheckoutContext,
    ServicePatch,
    SupplyChainPolicy,
} from '@deployer/contracts-entities'
import { toRegistryConfig } from '@deployer/docker'
import type { SecretFinding } from '@deployer/shared/core/modules/secrets/scan'
import type { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { beginHeavyWork } from '@deployer/shared/core/utils/heavy-work.registry'

import { attempt } from '../../../core/effects'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    BuildServerSelector,
    type BuildServerDecision,
} from '../../build-servers/build-server.selector'
import { BuildServerConfigStore } from '../../build-servers/build-server.store'
import { BitbucketCredentials } from '../../providers/code/bitbucket/services/bitbucket-credentials.service'
import { GiteaCredentials } from '../../providers/code/gitea/services/gitea-credentials.service'
import { GithubCredentials } from '../../providers/code/github/services/github-credentials.service'
import { GitlabCredentials } from '../../providers/code/gitlab/services/gitlab-credentials.service'
import { RegistryCredentials } from '../../runners/registry-credentials.service'
import { deploymentTimeout } from '../deployment-timeout.error'

import { buildCacheRefs, createCommitImageTag } from './build-cache'
import { scanBuildInputs } from './build-output.log'
import { BuilderRegistry } from './builder-registry.service'
import {
    BuilderGitPort,
    BuilderStateMachinePort,
    BuildCacheProbePort,
} from './builders.ports'
import {
    detectBuilder,
    type BuilderSelection,
} from './detect/builder-detection'
import { registryPushConfig } from './registry-config'
import {
    applyServicePatches,
    type AppliedServicePatch,
} from './service-patches'

import type { StaticSiteBuildInput } from './base/builder-strategy.interface'
import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'

/** Nothing in the checkout names a builder; the reason names the signal families it looked for. */
const NO_BUILDABLE_SIGNAL =
    'No builder could be detected: the repository root has no Dockerfile, compose file, ' +
    'railpack/nixpacks config, Cloud Native Buildpacks descriptor, or recognised language ' +
    'manifest, package-manager lockfile, runtime version pin, or workspace config (such as ' +
    'package.json, pnpm-lock.yaml, yarn.lock, package-lock.json, bun.lock, .nvmrc, ' +
    'pnpm-workspace.yaml, requirements.txt, pyproject.toml, Pipfile, go.mod, go.work, ' +
    'Cargo.toml, composer.json, Gemfile, .ruby-version, mix.exs, deno.json, global.json, or ' +
    '*.csproj/*.fsproj). Add a Dockerfile, choose a builder explicitly, or provide a prebuilt ' +
    'container image.'

type CliEnablement = {
    node?: boolean
    bun?: boolean
    npm?: boolean
    pnpm?: boolean
    yarn?: boolean
}

type CustomCommandsConfig = {
    cli?: CliEnablement
    buildCommand?: string
    runCommand?: string
}

export type BuildArtifactInput = {
    deploymentId: string
    serviceId: string
    builder: DeploymentBuilderKind | null
    /**
     * The Dockerfile the service names, relative to the repository root (`docker/Dockerfile.web`).
     * Stored on the service's provider config; the build cannot find it otherwise.
     */
    dockerfilePath?: string | null
    sourceCheckout: DeploymentSourceCheckoutContext | null
    fallbackContainerImage: string | null
    customCommands?: CustomCommandsConfig | null
    /**
     * The static builder's inputs. Present only for `builder: 'static'`: the
     * strategy turns them into an nginx image instead of running the repository.
     */
    staticSite?: StaticSiteBuildInput | null
    /** The compose file the service named, relative to the checkout. */
    composeFile?: string | null
    /** Compose profiles to activate for a compose build. */
    composeProfiles?: readonly string[] | null
    /** C10: the supply-chain policy the publisher applies after the build. */
    supplyChain?: SupplyChainPolicy | null
    /**
     * Build-time variables (`ARG`) saved on the service. They are visible in the image history,
     * so this must never carry a secret: `buildSecrets` exists for that.
     */
    buildArgs?: Readonly<Record<string, string>> | null
    /**
     * BuildKit secrets, name → value, resolved for this deployment. Mounted per
     * `RUN --mount=type=secret,id=<name>,env=<name>`; never a build arg and never logged.
     */
    buildSecrets?: Readonly<Record<string, string>> | null
    /** One line of build output; the caller persists it (DEPLOY-044). */
    onProgressLine?: ((line: string) => void) | undefined
    /**
     * Credential shapes found in the plan (compose file, build args, custom commands).
     * The caller records them on the deployment log; the raw values never leave this
     * function.
     */
    onSecretFindings?:
        ((findings: readonly SecretFinding[]) => void) | undefined
    /**
     * Called once the builder is resolved, with the evidence that decided it (DEPLOY-010).
     *
     * An Effect rather than a callback so the queue worker can record the choice in the deployment
     * log and on the sealed manifest without leaving a floating Promise behind a build.
     */
    onBuilderSelected?:
        ((selection: BuilderSelection) => Effect.Effect<void>) | undefined
    /**
     * FEAT-046: service-owned file overlays written into the checkout BEFORE
     * builder detection and the builder guards. A patch can therefore add the
     * Dockerfile or compose file that decides the build.
     */
    patches?: readonly ServicePatch[] | null
    /**
     * Called after the overlays are applied, with paths and SHA-256 only. The
     * caller records them on the release manifest; content never travels.
     */
    onPatchesApplied?:
        | ((patches: readonly AppliedServicePatch[]) => Effect.Effect<void>)
        | undefined
    /** Aborts the build (cancel, lost lease). */
    signal?: AbortSignal | undefined
}

/** What a build reads from the Effect context: the checkout, the state machine, the strategy registry and the registry credentials. */
export type DeploymentArtifactBuilderRequirements =
    | BuilderGitPort
    | BuilderStateMachinePort
    | BuilderRegistry
    | BuildServerSelector
    | BuildServerConfigStore
    | RegistryCredentials
    | BuildCacheProbePort
    | GitlabCredentials
    | GiteaCredentials
    | BitbucketCredentials
    | GithubCredentials
    // Both credential services read the global database and the GitHub App registry when they run.
    | GitHubService
    | RuntimeDb
    | RuntimeDatabasePort

export type DeploymentArtifactBuilderShape = {
    /**
     * Produces the container image for a deployment; `null` means the runtime is addressed by project name (compose).
     *
     * The failure channel is `unknown` because one of the three refusals (the checkout/IO collaborator) is still
     * thrown rather than an Effect error, so it passes through unchanged; `RuntimeInvalid` is mapped by kind at the
     * `.effect()` boundary and `DockerError` reaches it from a strategy.
     */
    readonly buildContainerizedArtifact: (
        input: BuildArtifactInput
    ) => Effect.Effect<
        string | null,
        unknown,
        DeploymentArtifactBuilderRequirements
    >
}

/**
 * Turns a deployment's source into its artifact: validates the planner's decision, resolves the build context
 * (clone or upload extraction), guards the context against the builder's precondition, writes the custom-command
 * Dockerfile when one was asked for, then dispatches to the strategy the registry resolves.
 *
 * Each collaborator is yielded in the branch that uses it, so a build that never clones, or one that resolves to
 * `external`, does not require the checkout service at all. There is no `ports` record and no
 * `makeDeploymentArtifactBuilder(ports)` factory (`docs/architecture/service-implementation-rule.md`).
 */
export class DeploymentArtifactBuilder extends Context.Service<
    DeploymentArtifactBuilder,
    DeploymentArtifactBuilderShape
>()('runtime/DeploymentArtifactBuilder') {
    static readonly live = class DeploymentArtifactBuilderImpl implements DeploymentArtifactBuilderShape {
        buildContainerizedArtifact(
            input: BuildArtifactInput
        ): ReturnType<
            DeploymentArtifactBuilderShape['buildContainerizedArtifact']
        > {
            return Effect.gen(function* () {
                const deploymentStateMachineService =
                    yield* BuilderStateMachinePort
                const hasCustomCommands = hasCustomCommandsIn(
                    input.customCommands ?? null
                )
                const stateMachine = deploymentStateMachineService.evaluate({
                    provider: resolveProviderKind(input.sourceCheckout),
                    builder: input.builder,
                    runner: null,
                    hasContainerImage: Boolean(
                        input.fallbackContainerImage?.trim()
                    ),
                    hasCustomBuildCommand: Boolean(
                        input.customCommands?.buildCommand?.trim()
                    ),
                    hasCustomRunCommand: Boolean(
                        input.customCommands?.runCommand?.trim()
                    ),
                })
                if (!stateMachine.canProceed) {
                    return yield* new RuntimeInvalid({
                        reason: stateMachine.violations
                            .map((v) => v.message)
                            .join(' '),
                    })
                }

                // Scan the plan values before anything consumes them. A build arg that
                // carries a credential is already a mistake (it lands in the image
                // history); the guard records the evidence without copying the value.
                const inputScan = scanBuildInputs({
                    dockerfilePath: input.dockerfilePath ?? null,
                    composeFile: input.composeFile ?? null,
                    composeProfiles: input.composeProfiles ?? null,
                    buildArgs: input.buildArgs ?? null,
                    customCommands: input.customCommands ?? null,
                })
                if (inputScan.findings.length > 0) {
                    input.onSecretFindings?.(inputScan.findings)
                    input.onProgressLine?.(
                        `Secret guard: ${String(inputScan.findings.length)} credential-shaped value(s) in build inputs (${inputScan.redactedKeys.join(', ')}); the values were not logged.`
                    )
                }

                const isCustomManagedBuilder =
                    !input.builder && hasCustomCommands
                let effectiveBuilder: DeploymentBuilderKind | null =
                    stateMachine.normalizedBuilder
                // Why the builder is what it is. `null` means "not decided yet": a configured builder
                // already explains itself, a detected one gets its evidence below.
                let selection: BuilderSelection | null =
                    input.builder !== null && effectiveBuilder !== null
                        ? {
                              builder: effectiveBuilder,
                              reason: `Builder '${input.builder}' was configured on the deployment plan`,
                              source: 'configured',
                          }
                        : null

                if (effectiveBuilder === 'external') {
                    if (hasCustomCommands) {
                        return yield* new RuntimeInvalid({
                            reason: "Custom build/run commands require a containerized builder and cannot be used with builder 'external'",
                        })
                    }
                    if (
                        !input.fallbackContainerImage ||
                        input.fallbackContainerImage.trim().length === 0
                    ) {
                        return yield* new RuntimeInvalid({
                            reason: "Builder 'external' requires an explicit prebuilt container image",
                        })
                    }
                    yield* reportBuilderSelection(
                        input,
                        selection ?? {
                            builder: 'external',
                            reason: 'The source is a prebuilt container image, so no build runs',
                            source: 'plan',
                        }
                    )
                    return input.fallbackContainerImage
                }

                // A POD is a prebuilt primary image plus sidecars: `docker_compose`
                // is its RUNNER, not a build. There is no repository to check out.
                if (
                    effectiveBuilder === 'docker_compose' &&
                    input.fallbackContainerImage?.trim()
                ) {
                    yield* reportBuilderSelection(
                        input,
                        selection ?? {
                            builder: 'docker_compose',
                            reason: 'The primary image is prebuilt and the sidecars run beside it, so no build runs',
                            source: 'plan',
                        }
                    )
                    return input.fallbackContainerImage
                }

                const sourceCheckout = input.sourceCheckout

                // Resolve build context from source provider
                let buildContextPath: string

                if (
                    sourceCheckout?.provider === 'github' ||
                    sourceCheckout?.provider === 'gitlab' ||
                    sourceCheckout?.provider === 'gitea' ||
                    sourceCheckout?.provider === 'bitbucket'
                ) {
                    // All four providers resolve to a cloneable URL + ref (the git port is
                    // provider-agnostic).
                    const gitService = yield* BuilderGitPort
                    // A private repository clones with the credential stored for it; the git port
                    // keeps it out of the URL, the argv and every log line.
                    const credential =
                        sourceCheckout.provider === 'gitlab'
                            ? yield* (yield* GitlabCredentials).forRepository(
                                  sourceCheckout.repositoryUrl
                              )
                            : sourceCheckout.provider === 'gitea'
                              ? yield* (yield* GiteaCredentials).forRepository(
                                    sourceCheckout.repositoryUrl
                                )
                              : sourceCheckout.provider === 'bitbucket'
                                ? yield* (yield* BitbucketCredentials).forRepository(
                                      sourceCheckout.repositoryUrl
                                  )
                                : yield* (yield* GithubCredentials).forService(
                                      input.serviceId
                                  )
                    buildContextPath = yield* gitService.cloneRepository({
                        url: sourceCheckout.repositoryUrl,
                        branch: sourceCheckout.branch,
                        commit: sourceCheckout.commitSha,
                        deploymentId: input.deploymentId,
                        ...(credential === null ? {} : { credential }),
                    })
                } else if (sourceCheckout?.provider === 'upload') {
                    if (!sourceCheckout.uploadPath?.trim()) {
                        return yield* new RuntimeInvalid({
                            reason: 'Upload source checkout must include uploadPath for build stage',
                        })
                    }

                    const uploadPath = sourceCheckout.uploadPath
                    const uploadStat = yield* attempt(() => stat(uploadPath))
                    if (uploadStat.isFile()) {
                        const gitService = yield* BuilderGitPort
                        buildContextPath =
                            yield* gitService.extractUploadedFile({
                                filePath: uploadPath,
                                deploymentId: input.deploymentId,
                            })
                    } else {
                        buildContextPath = uploadPath
                    }
                } else {
                    return yield* new RuntimeInvalid({
                        reason:
                            `Provider '${sourceCheckout?.provider ?? 'none'}' is not supported for builder '${effectiveBuilder ?? 'none'}'. ` +
                            'Supported providers: github, gitlab, gitea, bitbucket, upload',
                    })
                }

                // FEAT-046: the overlays land before detection and the builder guards, so a
                // patch that adds a Dockerfile (or compose file) is visible to both. A failure
                // here fails the build: no partially-applied context reaches a builder.
                let appliedPatches: readonly AppliedServicePatch[] = []
                if (input.patches !== undefined && input.patches !== null) {
                    appliedPatches = yield* applyServicePatches({
                        buildContextPath,
                        patches: input.patches,
                    })
                    if (input.onPatchesApplied !== undefined) {
                        yield* input.onPatchesApplied(appliedPatches)
                    }
                }

                // A compose file can carry an inline credential (`environment:`, `args:`).
                // Scan the content before the engine reads it; the content itself never
                // reaches the build log, only the finding summary.
                if (
                    effectiveBuilder === 'docker_compose' &&
                    input.composeFile !== undefined &&
                    input.composeFile !== null &&
                    input.composeFile.trim() !== ''
                ) {
                    const composePath = path.join(
                        buildContextPath,
                        input.composeFile.trim()
                    )
                    if (existsSync(composePath)) {
                        const composeScan = scanBuildInputs({
                            composeContent: readFileSync(composePath, 'utf8'),
                        })
                        if (composeScan.findings.length > 0) {
                            input.onSecretFindings?.(composeScan.findings)
                            input.onProgressLine?.(
                                `Secret guard: compose file '${input.composeFile.trim()}' contains ${String(composeScan.findings.length)} credential-shaped value(s); the content was not logged.`
                            )
                        }
                    }
                }

                // No configured builder: the checkout decides, and the reason travels with the choice.
                // Before this, the only signal was a root Dockerfile and a Node or static repository
                // failed with a sentence that named nothing it had.
                if (!effectiveBuilder) {
                    const detected = detectBuilder(buildContextPath)
                    if (detected === null || detected.kind === 'unsupported') {
                        if (input.fallbackContainerImage?.trim()) {
                            yield* reportBuilderSelection(input, {
                                builder: 'external',
                                reason: 'The checkout names no builder, so the prebuilt container image the deployment provided is used',
                                source: 'plan',
                            })
                            return input.fallbackContainerImage
                        }
                        return yield* new RuntimeInvalid({
                            reason: detected?.reason ?? NO_BUILDABLE_SIGNAL,
                        })
                    }
                    effectiveBuilder = detected.builder
                    selection = {
                        builder: detected.builder,
                        reason: detected.reason,
                        source: 'detected',
                    }
                }

                const builderSelection: BuilderSelection = selection ?? {
                    builder: effectiveBuilder,
                    reason: 'Custom build/run commands are compiled into a generated Dockerfile',
                    source: 'plan',
                }

                yield* assertBuilderContextGuards(
                    effectiveBuilder,
                    buildContextPath,
                    {
                        allowDockerfileGuardBypass: isCustomManagedBuilder,
                        ...(input.dockerfilePath?.trim()
                            ? { dockerfilePath: input.dockerfilePath.trim() }
                            : {}),
                    }
                )

                // Build inputs are validated before anything is rendered from them, so a rejected
                // name never reaches a Dockerfile or the engine.
                const buildArgs = yield* normalizeBuildArgs(
                    input.buildArgs ?? null
                )
                const buildSecrets = yield* normalizeBuildSecrets(
                    input.buildSecrets ?? null
                )
                for (const key of Object.keys(buildArgs)) {
                    if (key in buildSecrets) {
                        return yield* new RuntimeInvalid({
                            reason: `build arg '${key}' is also declared as a build secret; a secret must never be passed as a build arg because build args are visible in the image history`,
                        })
                    }
                }

                const customDockerfileName =
                    yield* prepareCustomBuilderDockerfileIfNeeded({
                        builder: effectiveBuilder,
                        buildContextPath,
                        customCommands: input.customCommands ?? null,
                        buildArgNames: Object.keys(buildArgs),
                        buildSecretIds: Object.keys(buildSecrets),
                    })

                // Recorded before dispatch: a build that then fails still says which builder was
                // chosen and what in the checkout decided it.
                yield* reportBuilderSelection(input, builderSelection)

                // Dispatch goes through the registry, not an if-chain: the old chain sent nixpacks/
                // buildpack/railpack to `buildImage` with no Dockerfile and threw "Dockerfile not found".
                // Everything above is builder-independent (checkout, extraction, guard, custom-command
                // Dockerfile); only artifact production lives in a strategy.
                const builderRegistry = yield* BuilderRegistry
                const strategy = yield* builderRegistry
                    .resolve(effectiveBuilder, {
                        // A generated Dockerfile does not need the builder's toolchain.
                        allowUnavailable: customDockerfileName !== null,
                    })
                    // The registry knows whether the toolchain is installed; the caller knows WHY this
                    // builder was picked. One message answers both ("detected Node… installed?").
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new RuntimeInvalid({
                                    reason: `${builderSelection.reason}. ${error.reason}`,
                                })
                        )
                    )

                const builder = effectiveBuilder
                // Read once: the build's base images resolve against every credential, and the push
                // picks the one serving the configured registry from the same rows.
                const credentialSource = yield* RegistryCredentials
                const credentials = yield* credentialSource.list()

                // DEPLOY-048: build inputs are validated once, here, where both the strategy and the
                // saved config are known — never inline in a generated Dockerfile.
                const dockerfileBuild =
                    effectiveBuilder === 'dockerfile' ||
                    customDockerfileName !== null
                if (
                    !dockerfileBuild &&
                    (Object.keys(buildArgs).length > 0 ||
                        Object.keys(buildSecrets).length > 0)
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `build args and build secrets are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by '${effectiveBuilder}'`,
                    })
                }

                // An image build is CPU/IO heavy and long-lived; report it so an image scan
                // started meanwhile plans itself serial (see `docker/services/scan-concurrency.ts`).
                // DEPLOY-050: the cache identity of this build. On one node the service's own image
                // tag is the cache; with a registry it is exported/imported per service AND branch,
                // so a pruned image or a different build node does not throw the layers away.
                const registry = registryPushConfig()
                const branch = sourceBranchOf(input.sourceCheckout)
                const cacheRefs = buildCacheRefs({
                    registry,
                    serviceId: input.serviceId,
                    branch,
                })
                // The tag records builder and custom commands too: a switch changes the image even
                // though the commit did not, and reusing the old one would run something else.
                const commitSha = sourceCommitShaOf(input.sourceCheckout)
                const commitTag =
                    commitSha !== null
                        ? createCommitImageTag({
                              serviceId: input.serviceId,
                              commitSha,
                              builder,
                              customCommands: input.customCommands ?? null,
                              buildArgs,
                              patches: appliedPatches,
                          })
                        : null
                // A registry deploy is pinned by digest, so it never skips: the digest must come from
                // a push this run. A single-node deploy of a commit that already produced this exact
                // image has nothing to build (compose addresses a project, not an image).
                if (
                    registry === null &&
                    commitTag !== null &&
                    effectiveBuilder !== 'docker_compose'
                ) {
                    const probe = yield* BuildCacheProbePort
                    if (yield* probe.exists(commitTag)) {
                        yield* Effect.logInfo(
                            `Reusing ${commitTag}: this commit already produced that image`
                        )
                        input.onProgressLine?.(
                            `Reusing the image built for this commit; nothing to rebuild (${commitTag})`
                        )
                        return commitTag
                    }
                }

                // The ref and the commit are build inputs too: a Dockerfile that
                // stamps a version (`ARG RELEASE_TAG`) never saw the tag before,
                // so every image said "dev". They are not secrets and the saved
                // build args still win an explicitly-set key.
                const refOf = (): string | null => {
                    const checkout = input.sourceCheckout
                    return checkout &&
                        (checkout.provider === 'github' ||
                            checkout.provider === 'gitlab' ||
                            checkout.provider === 'gitea' ||
                            checkout.provider === 'bitbucket') &&
                        checkout.branch.trim() !== ''
                        ? checkout.branch.trim()
                        : null
                }
                const commitOf = (): string | null => {
                    const checkout = input.sourceCheckout
                    return checkout &&
                        'commitSha' in checkout &&
                        typeof checkout.commitSha === 'string' &&
                        checkout.commitSha.trim() !== ''
                        ? checkout.commitSha.trim()
                        : null
                }
                const ref = refOf()
                const commit = commitOf()
                const effectiveBuildArgs =
                    dockerfileBuild && (ref !== null || commit !== null)
                        ? {
                              ...(ref === null
                                  ? {}
                                  : { RELEASE_TAG: ref, GIT_REF: ref }),
                              ...(commit === null
                                  ? {}
                                  : { GIT_COMMIT: commit }),
                              ...buildArgs,
                          }
                        : buildArgs
                // FEAT-044: choose the engine before the heavy build starts. The
                // selector owns the registry refusal, the health probe, the
                // concurrency lease and the fallback policy; the builder only
                // carries the resulting engine into the strategy and publisher.
                //
                // Selection is the OUTER acquire: a remote slot must be released
                // even if the build is interrupted between the probe and the
                // heavy-work acquisition.
                const remoteEligible = buildRunsOnRemoteEngine(
                    builder,
                    customDockerfileName
                )
                const buildServerDecision: Effect.Effect<
                    BuildServerDecision,
                    RuntimeInvalid,
                    BuildServerConfigStore | RuntimeDb | RuntimeDatabasePort
                > = remoteEligible
                    ? (yield* BuildServerSelector).select()
                    : Effect.succeed({
                          mode: 'local',
                          reason: 'Compose and buildpack-toolchain builds stay on the local Docker engine',
                      })
                const result = yield* Effect.acquireUseRelease(
                    buildServerDecision,
                    (decision) =>
                        Effect.gen(function* () {
                            if (decision.mode === 'remote') {
                                yield* Effect.logInfo(
                                    `Building on remote build server '${decision.serverName}'`
                                )
                                input.onProgressLine?.(
                                    `Building on remote build server ${decision.serverName}`
                                )
                            } else {
                                yield* Effect.logInfo(
                                    `Building on the local Docker engine: ${decision.reason}`
                                )
                                if (
                                    remoteEligible &&
                                    decision.fallback === true
                                ) {
                                    input.onProgressLine?.(decision.reason)
                                }
                            }
                            return yield* Effect.acquireUseRelease(
                                Effect.sync(() => beginHeavyWork('build')),
                                () =>
                                    strategy
                                        .build({
                                            buildContextPath,
                                            deploymentId: input.deploymentId,
                                            serviceId: input.serviceId,
                                            dockerfileName:
                                                customDockerfileName ??
                                                (input.dockerfilePath?.trim()
                                                    ? input.dockerfilePath.trim()
                                                    : null),
                                            imageTag: createImageTag({
                                                serviceId: input.serviceId,
                                                deploymentId:
                                                    input.deploymentId,
                                                builder,
                                            }),
                                            // Only registry descriptors: a single-node build already has the
                                            // daemon's own layer cache, and passing the service's local tag as
                                            // `cachefrom` makes the engine try to RESTORE it as a cache image. On
                                            // a containerd image store that restore fails ("creating image
                                            // moby-dangling@… failed because it already exists, but failed to
                                            // resolve") and the whole build dies — the cache must never be able
                                            // to fail the build it was meant to speed up.
                                            cacheFrom: cacheRefs.importRefs,
                                            ...(cacheRefs.exportRefs.length > 0
                                                ? {
                                                      cacheTo:
                                                          cacheRefs.exportRefs,
                                                  }
                                                : {}),
                                            ...(commitTag !== null
                                                ? { commitTag }
                                                : {}),
                                            registryConfig:
                                                toRegistryConfig(credentials),
                                            registryCredentials: credentials,
                                            ...(Object.keys(effectiveBuildArgs)
                                                .length > 0
                                                ? {
                                                      buildArgs:
                                                          effectiveBuildArgs,
                                                  }
                                                : {}),
                                            ...(Object.keys(buildSecrets)
                                                .length > 0
                                                ? { buildSecrets }
                                                : {}),
                                            ...(input.staticSite === null ||
                                            input.staticSite === undefined
                                                ? {}
                                                : {
                                                      staticSite:
                                                          input.staticSite,
                                                  }),
                                            ...(input.composeFile === null ||
                                            input.composeFile === undefined
                                                ? {}
                                                : {
                                                      composeFile:
                                                          input.composeFile,
                                                  }),
                                            ...(input.composeProfiles ===
                                                null ||
                                            input.composeProfiles === undefined
                                                ? {}
                                                : {
                                                      composeProfiles:
                                                          input.composeProfiles,
                                                  }),
                                            ...(input.supplyChain === null ||
                                            input.supplyChain === undefined
                                                ? {}
                                                : {
                                                      supplyChain:
                                                          input.supplyChain,
                                                  }),
                                            // FEAT-044: remote image builds use the remote daemon for
                                            // the build, and the same engine reaches the publisher.
                                            ...(decision.mode === 'remote'
                                                ? { engine: decision.engine }
                                                : {}),
                                            onProgressLine:
                                                input.onProgressLine,
                                            signal: input.signal,
                                        })
                                        // DEPLOY-049: a build that never ends starves the node. The ceiling is
                                        // configurable, and hitting it is a failure with an actionable reason.
                                        .pipe(
                                            Effect.timeoutOrElse({
                                                duration: Duration.millis(
                                                    resolveBuildTimeoutMs()
                                                ),
                                                orElse: () =>
                                                    Effect.fail(
                                                        // DEPLOY-021: typed, and classified as infrastructure by
                                                        // the queue, so a hung build is retried instead of being
                                                        // reported as a validation failure.
                                                        deploymentTimeout({
                                                            phase: 'build',
                                                            deploymentId:
                                                                input.deploymentId,
                                                            timeoutMs:
                                                                resolveBuildTimeoutMs(),
                                                        })
                                                    ),
                                            })
                                        ),
                                (release) => Effect.sync(release)
                            )
                        }),
                    (decision) =>
                        decision.mode === 'remote'
                            ? decision.release.pipe(
                                  Effect.andThen(decision.dispose)
                              )
                            : Effect.void
                )

                // `null` is a legitimate result for compose: the runtime is addressed by project name.
                return result.image
            })
        }
    }
}

/**
 * FEAT-044: which builds may leave this node.
 *
 * Only an IMAGE build can be sent to the remote daemon. A generated Dockerfile
 * (custom commands) is an image build even when the registered builder is
 * nixpacks/buildpack/railpack. Compose (a local `docker compose` CLI run) and a
 * buildpack TOOLCHAIN build (a local binary driving the local daemon) stay
 * local, deliberately, because neither has a remote implementation.
 */
export function buildRunsOnRemoteEngine(
    builder: DeploymentBuilderKind,
    generatedDockerfileName: string | null
): boolean {
    if (generatedDockerfileName !== null) return true
    return builder === 'dockerfile' || builder === 'static'
}

function reportBuilderSelection(
    input: BuildArtifactInput,
    selection: BuilderSelection
): Effect.Effect<void> {
    return input.onBuilderSelected === undefined
        ? Effect.void
        : input.onBuilderSelected(selection)
}

function hasCustomCommandsIn(
    customCommands: CustomCommandsConfig | null
): boolean {
    const buildCommand = customCommands?.buildCommand?.trim() ?? null
    const runCommand = customCommands?.runCommand?.trim() ?? null
    return buildCommand !== null || runCommand !== null
}

function resolveProviderKind(
    sourceCheckout: DeploymentSourceCheckoutContext | null
): 'github' | 'gitlab' | 'gitea' | 'bitbucket' | 'upload' | 'custom' {
    if (!sourceCheckout) {
        return 'upload'
    }
    if (sourceCheckout.provider === 'github') {
        return 'github'
    }
    if (sourceCheckout.provider === 'gitlab') {
        // A GitLab checkout used to be labelled `upload` here: the state machine then evaluated a
        // different provider than the one the deployment came from.
        return 'gitlab'
    }
    if (sourceCheckout.provider === 'gitea') {
        return 'gitea'
    }
    if (sourceCheckout.provider === 'bitbucket') {
        return 'bitbucket'
    }
    if (sourceCheckout.provider === 'custom') {
        return 'custom'
    }
    return 'upload'
}

/**
 * DEPLOY-050: only the git providers (github/gitlab/gitea) carry a `branch` and a `commitSha`; the
 * upload and custom arms of the checkout union do not. Read them through `in` guards instead of a
 * cast, so a new provider arm cannot silently read an absent field as `undefined`.
 */
function sourceBranchOf(
    sourceCheckout: DeploymentSourceCheckoutContext | null
): string | null {
    if (sourceCheckout === null) return null
    return 'branch' in sourceCheckout ? sourceCheckout.branch : null
}

function sourceCommitShaOf(
    sourceCheckout: DeploymentSourceCheckoutContext | null
): string | null {
    if (sourceCheckout === null) return null
    return 'commitSha' in sourceCheckout
        ? (sourceCheckout.commitSha ?? null)
        : null
}

/** `ARG`/secret ids are Dockerfile identifiers: anything else is refused, never escaped. */
const BUILD_INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
/** A custom command is a build instruction, not a script file; both ends are bounded. */
const MAX_CUSTOM_COMMAND_CHARS = 4_096
/** One build may not run forever; a build that hits this is cancelled and failed. */
const DEFAULT_BUILD_TIMEOUT_MS = 30 * 60 * 1000

/** Build args by the saved service; an invalid `ARG` name is refused before it reaches a Dockerfile. */
function normalizeBuildArgs(
    args: Readonly<Record<string, string>> | null
): Effect.Effect<Record<string, string>, RuntimeInvalid> {
    return Effect.gen(function* () {
        const normalized: Record<string, string> = {}
        for (const [key, value] of Object.entries(args ?? {})) {
            if (!BUILD_INPUT_NAME.test(key)) {
                return yield* new RuntimeInvalid({
                    reason: `build arg name '${key}' is not a valid ARG identifier`,
                })
            }
            normalized[key] = value
        }
        return normalized
    })
}

/** Build secrets by the saved service; the ids become BuildKit secret mounts. */
function normalizeBuildSecrets(
    secrets: Readonly<Record<string, string>> | null
): Effect.Effect<Record<string, string>, RuntimeInvalid> {
    return Effect.gen(function* () {
        const normalized: Record<string, string> = {}
        for (const [key, value] of Object.entries(secrets ?? {})) {
            if (!BUILD_INPUT_NAME.test(key)) {
                return yield* new RuntimeInvalid({
                    reason: `build secret name '${key}' is not a valid BuildKit secret id`,
                })
            }
            normalized[key] = value
        }
        return normalized
    })
}

function resolveBuildTimeoutMs(): number {
    const parsed = Number(
        process.env.DEPLOYER_BUILD_TIMEOUT_MS ?? DEFAULT_BUILD_TIMEOUT_MS
    )
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DEFAULT_BUILD_TIMEOUT_MS
}

/** Executables the CLI policy knows, by basename, so `/root/.bun/bin/bun` is not a bypass. */
const CLI_BY_EXECUTABLE: Record<string, keyof CliEnablement> = {
    node: 'node',
    npm: 'npm',
    npx: 'npm',
    pnpm: 'pnpm',
    pnpx: 'pnpm',
    yarn: 'yarn',
    bun: 'bun',
    bunx: 'bun',
}

function prepareCustomBuilderDockerfileIfNeeded(input: {
    builder: DeploymentBuilderKind
    buildContextPath: string
    customCommands: CustomCommandsConfig | null | undefined
    buildArgNames: readonly string[]
    buildSecretIds: readonly string[]
}) {
    return Effect.gen(function* () {
        const buildCommand = input.customCommands?.buildCommand?.trim()
        const runCommand = input.customCommands?.runCommand?.trim()

        if (!buildCommand && !runCommand) {
            return null
        }

        yield* assertCustomCommandsSafe({
            buildCommand,
            runCommand,
            cli: input.customCommands?.cli,
        })

        const dockerfileName = 'Dockerfile.deployer.custom'
        const dockerfilePath = path.join(input.buildContextPath, dockerfileName)
        const content = renderCustomBuilderDockerfile({
            builder: input.builder,
            buildCommand,
            runCommand,
            cli: input.customCommands?.cli,
            buildArgNames: input.buildArgNames,
            buildSecretIds: input.buildSecretIds,
        })
        yield* attempt(() => writeFile(dockerfilePath, content, 'utf8'))
        return dockerfileName
    })
}

/**
 * Why a token scanner and not a regex: the regex matched only `bun` at a word boundary, so
 * `/root/.bun/bin/bun`, `bunx` and `; bun` all slipped a disabled CLI through. Commands are
 * split into segments and their argv[0] basename is checked; a command substitution is refused
 * outright instead of being handed to a shell inside the image.
 */
function assertCustomCommandsSafe(input: {
    buildCommand?: string | undefined
    runCommand?: string | undefined
    cli?: CliEnablement | undefined
}) {
    return Effect.gen(function* () {
        const cli = input.cli ?? {}
        if (cli.bun && (cli.node || cli.npm || cli.pnpm || cli.yarn)) {
            return yield* new RuntimeInvalid({
                reason: 'custom command CLI policy enables bun together with node/npm/pnpm/yarn; the generated image carries one runtime from a pinned official image, so enable bun or node, not both',
            })
        }
        const commands = [
            ['build', input.buildCommand],
            ['run', input.runCommand],
        ] as const

        for (const [phase, command] of commands) {
            const trimmed = command?.trim()
            if (!trimmed) {
                continue
            }
            if (trimmed.length > MAX_CUSTOM_COMMAND_CHARS) {
                return yield* new RuntimeInvalid({
                    reason: `custom ${phase} command is longer than ${String(MAX_CUSTOM_COMMAND_CHARS)} characters`,
                })
            }
            if (/[\0\r\n]/.test(trimmed) || /[$]\(|`/.test(trimmed)) {
                return yield* new RuntimeInvalid({
                    reason: `custom ${phase} command contains command substitution or a line break, which is not executed at build time`,
                })
            }
            for (const executable of executablesIn(trimmed)) {
                const tool = CLI_BY_EXECUTABLE[executable]
                if (tool && !cli[tool]) {
                    return yield* new RuntimeInvalid({
                        reason: `custom command uses '${tool}' but execution.customCommands.cli.${tool} is disabled`,
                    })
                }
            }
        }
    })
}

/** argv[0] of every `&&`/`||`/`;`/`|` segment, with leading `KEY=value` assignments skipped. */
function executablesIn(command: string): string[] {
    const executables: string[] = []
    for (const segment of command.split(/&&|\|\||;|\||&/)) {
        const words = segment.trim().split(/\s+/).filter(Boolean)
        let index = 0
        while (
            index < words.length &&
            /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index] ?? '')
        ) {
            index += 1
        }
        const executable = words[index]
        if (executable) {
            executables.push(path.basename(executable))
        }
    }
    return executables
}

/**
 * The generated Dockerfile for custom build/run commands.
 *
 * DEPLOY-049: the toolchain comes from a pinned official image (never a `curl | bash`
 * installer), the user's build runs as the unprivileged `deployer` user, and the run command
 * is the container command. Only `apk add` runs as root, because package installation is image
 * setup rather than the operator's code. A build that needs root is refused at runtime by the
 * OS: that is the point, and the failure is the operator's to see.
 */
function renderCustomBuilderDockerfile(input: {
    builder: DeploymentBuilderKind
    buildCommand?: string
    runCommand?: string
    cli?: CliEnablement
    buildArgNames: readonly string[]
    buildSecretIds: readonly string[]
}): string {
    const cli = input.cli ?? {}
    const buildCommand =
        input.buildCommand ?? "echo 'no custom build command provided'"
    const runCommand = input.runCommand ?? 'npm start'

    // Pinned official images: bun and node ship their own runtime, so nothing is downloaded
    // from a script host at build time. `corepack` is bundled with node.
    const baseImage = cli.bun
        ? 'oven/bun:1-alpine'
        : cli.node || cli.npm || cli.pnpm || cli.yarn
          ? 'node:22-alpine'
          : 'alpine:3.20'

    const secretMounts = input.buildSecretIds.map(
        (id) => `--mount=type=secret,id=${id},env=${id}`
    )
    const buildRun =
        secretMounts.length === 0
            ? `RUN sh -lc ${JSON.stringify(buildCommand)}`
            : [
                  `RUN ${secretMounts[0] ?? ''}`,
                  ...secretMounts.slice(1),
                  `    sh -lc ${JSON.stringify(buildCommand)}`,
              ].join(' \\\n    ')

    return [
        `FROM ${baseImage}`,
        // Explicit: a base image that already defaults to an unprivileged user could not run
        // `apk add`; the steps after the user switch are the unprivileged ones.
        'USER root',
        'RUN apk add --no-cache bash git',
        ...(cli.pnpm || cli.yarn ? ['RUN corepack enable'] : []),
        'RUN addgroup -S -g 10001 deployer && adduser -S -u 10001 -G deployer deployer && mkdir -p /app && chown -R deployer:deployer /app',
        'WORKDIR /app',
        'COPY --chown=deployer:deployer . .',
        ...input.buildArgNames.map((name) => `ARG ${name}`),
        'USER deployer',
        buildRun,
        `CMD ["sh", "-lc", ${JSON.stringify(runCommand)}]`,
        `LABEL deployer.builder=${JSON.stringify(input.builder)}`,
    ].join('\n')
}

function assertBuilderContextGuards(
    builder: DeploymentBuilderKind,
    contextPath: string,
    options?: {
        allowDockerfileGuardBypass?: boolean
        /** The Dockerfile the service named, relative to the context. */
        dockerfilePath?: string
    }
) {
    return Effect.gen(function* () {
        if (builder === 'dockerfile') {
            if (options?.allowDockerfileGuardBypass) {
                return
            }
            const named = options?.dockerfilePath?.trim() ?? ''
            if (
                !existsSync(
                    path.join(contextPath, named === '' ? 'Dockerfile' : named)
                )
            ) {
                return yield* new RuntimeInvalid({
                    reason:
                        named === ''
                            ? "Builder 'dockerfile' requires a Dockerfile in the source context"
                            : `Builder 'dockerfile': the configured Dockerfile '${named}' is not in the source context`,
                })
            }
            return
        }

        if (builder === 'docker_compose') {
            const composeCandidates = [
                'docker-compose.yml',
                'docker-compose.yaml',
                'compose.yml',
                'compose.yaml',
            ]
            const hasCompose = composeCandidates.some((candidate) =>
                existsSync(path.join(contextPath, candidate))
            )
            if (!hasCompose) {
                return yield* new RuntimeInvalid({
                    reason: "Builder 'docker_compose' requires a compose file in upload context",
                })
            }
            return
        }

        // nixpacks/buildpack/railpack have no context guard on purpose: they produce their own
        // build plan from the source tree. Their requirements are enforced by their strategy.
    })
}

/**
 * The engine repository every image of a service lives under (`deployer/<service>`).
 * Exported so image GC can find a service's tags on the engine even after row
 * retention deleted the deployments that named them (DEPLOY-052).
 */
export function createImageRepository(serviceId: string): string {
    const servicePart =
        serviceId
            .toLowerCase()
            .replace(/[^a-z0-9_.-]/g, '-')
            .slice(0, 24)
            // A sliced UUID can end on a separator; Docker rejects `name-:tag`.
            .replace(/[-_.]+$/, '') || 'x'
    return `deployer/${servicePart}`
}

/** The image tag scheme, in one place so every builder derives the same tag. */
export function createImageTag(input: {
    serviceId: string
    deploymentId: string
    builder: DeploymentBuilderKind
}): string {
    const normalize = (value: string) =>
        value.toLowerCase().replace(/[^a-z0-9_.-]/g, '-')
    // A sliced UUID can end on a separator; Docker rejects `name-:tag` ("invalid reference format").
    const cut = (value: string, max: number) =>
        normalize(value)
            .slice(0, max)
            .replace(/[-_.]+$/, '') || 'x'
    const deploymentPart = cut(input.deploymentId, 32)
    const builderPart = cut(input.builder, 24)
    return `${createImageRepository(input.serviceId)}:${deploymentPart}-${builderPart}`
}

/**
 * The service's build-cache tag: the previous image of THIS service, used as
 * `cachefrom` on the next build so unchanged layers are reused instead of rebuilt.
 * Keyed by service (not deployment) on purpose — a redeploy is the whole point.
 */
export function createImageCacheTag(serviceId: string): string {
    return `${createImageRepository(serviceId)}:cache`
}
