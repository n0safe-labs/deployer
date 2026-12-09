import type { SupplyChainPolicy } from '@deployer/contracts-entities'
import type {
    DockerEngineShape,
    DockerError,
    RegistryCredential,
} from '@deployer/docker'

import type { RuntimeInvalid } from '../../../../core/runtime.errors'
import type Docker from 'dockerode'
import type { Effect } from 'effect'

/**
 * BuilderStrategy — the public entry point for "how do we turn source into an artifact".
 *
 * ── WHY THIS INTERFACE EXISTS ────────────────────────────────────────────
 * `DeploymentArtifactBuilderService` used to dispatch with an inline chain:
 *
 *   if (builder === "dockerfile")      { … buildImage(…) }
 *   if (builder === "docker_compose")  { … buildCompose(…) }
 *   // nixpacks/buildpack/railpack remain containerized via docker image build.
 *
 * The trailing comment was the bug: those three fell through to `buildImage` with no
 * `dockerfileName`, which throws "Dockerfile not found". The UI offered six builders
 * and three of them could never succeed, and because the chain was inline there was no
 * place to express "this builder is not implemented" — so nothing did.
 *
 * With this seam, "is this builder real?" is answerable at RUNTIME (`isAvailable()`),
 * so the catalog the UI renders can be derived from the registry instead of being a
 * hand-maintained list that drifts from reality.
 *
 * ── WHY `isAvailable()` AND NOT ONLY `build()` ──────────────────────────
 * A strategy can be registered while its toolchain is absent (nixpacks needs the
 * `nixpacks` binary; a future strategy might need a remote builder). Reporting that
 * separately from "there is no strategy" lets the API reject with a precise reason
 * ("nixpacks is not installed on this node") instead of a generic
 * "unsupported builder", and lets the UI hide or disable the option honestly.
 */
export type BuilderStrategy = {
    /** Dispatch key, lowercase: "dockerfile" | "docker_compose" | "nixpacks" | … */
    readonly builderType: string

    /**
     * Whether this strategy can actually run here, right now.
     *
     * Synchronous on purpose: it is consulted on the trigger path (to reject early)
     * and when rendering the catalog (to decide what to offer). A strategy that needs
     * an async probe should cache the answer at boot.
     */
    isAvailable(): boolean

    /** Human-readable reason when `isAvailable()` is false. */
    unavailableReason(): string

    /**
     * Produce the artifact for an already-checked-out build context.
     *
     * The context (clone/extract, guards, custom-command Dockerfile) is prepared by
     * the caller because it is IDENTICAL for every strategy — duplicating it per
     * strategy would be the DRY violation this refactor removes.
     */
    build(
        context: BuilderStrategyContext
    ): Effect.Effect<BuilderStrategyResult, BuilderStrategyFailure>
}

/** What a strategy can refuse with: a precondition of its own, or the Docker engine failing. */
export type BuilderStrategyFailure = RuntimeInvalid | DockerError

export type BuilderStrategyContext = {
    /** Absolute path to the checked-out/extracted build context. */
    readonly buildContextPath: string
    /**
     * FEAT-044: the engine a remote-eligible build selected. Present only when
     * the build server supplied it; a strategy that builds an image must use
     * this engine instead of its constructor engine, so the image (and the
     * publisher's tag/push/inspect) lands on the remote daemon.
     *
     * Compose and buildpack-toolchain builds never receive one: they stay local
     * by design.
     */
    readonly engine?: DockerEngineShape | undefined
    /** The deployment this artifact belongs to (for tagging). */
    readonly deploymentId: string
    /** The service being deployed (for tagging). */
    readonly serviceId: string
    /**
     * Dockerfile the caller prepared for custom build/run commands, if any.
     *
     * Present only when the operator supplied custom commands; a strategy that
     * cannot honour it must reject rather than silently ignoring it.
     */
    readonly dockerfileName: string | null
    /**
     * The image tag to produce.
     *
     * Supplied by the caller rather than derived here so the tag SCHEME stays in one
     * place across every builder — a strategy deriving its own would make pruning,
     * cache tagging and cleanup impossible to implement once for all builders.
     */
    readonly imageTag: string
    /** Aborts when the deployment is cancelled or its job loses its lease; a strategy stops its build with it. */
    readonly signal?: AbortSignal | undefined
    /**
     * Every stored registry credential, as the engine's `X-Registry-Config`: a private base image in
     * the Dockerfile cannot be fetched anonymously. Absent when the platform holds no credential.
     */
    readonly registryConfig?: Docker.RegistryConfig | undefined
    /** The same credentials in raw form, for the step that pushes the built image. */
    readonly registryCredentials?: readonly RegistryCredential[] | undefined
    /**
     * One line of build output, as the engine produced it (ANSI kept). A strategy forwards it
     * to the engine; the caller owns batching, persistence and redaction (DEPLOY-044).
     */
    readonly onProgressLine?: ((line: string) => void) | undefined
    /**
     * Local images whose layers seed the build cache, most useful first. The caller
     * passes the service's own previous/cache tag, so a redeploy of a small change
     * reuses every unchanged layer instead of rebuilding from scratch.
     *
     * BuildKit exporter descriptors (`type=registry,ref=…`) belong here too: they import a
     * cache this daemon does not hold (DEPLOY-050).
     */
    readonly cacheFrom?: readonly string[] | undefined
    /**
     * BuildKit cache exporters (`cacheto`), e.g.
     * `type=registry,ref=registry/<service>:buildcache-<branch>,mode=max`. Empty for a
     * single-node install, where `cacheFrom` is the whole cache.
     */
    readonly cacheTo?: readonly string[] | undefined
    /**
     * The tag a successful build leaves so a repeat build of the same commit, builder and
     * custom commands can be skipped. The publisher applies it after a successful build.
     */
    readonly commitTag?: string | undefined
    /**
     * Build-time variables (`ARG`). Present only when the operator declared them for the
     * service; they land in the image history, so a secret must never be among them.
     */
    readonly buildArgs?: Readonly<Record<string, string>> | undefined
    /**
     * BuildKit secrets, name → value, consumed by `RUN --mount=type=secret,id=<name>`.
     * Only a Dockerfile build can mount them; a toolchain build must refuse rather than
     * silently drop a secret the Dockerfile expects.
     */
    readonly buildSecrets?: Readonly<Record<string, string>> | undefined
    /**
     * Static-site inputs: the strategy builds `buildCommand` and serves `outputDir`
     * through nginx. Present only for the `static` builder, which produces an nginx
     * image instead of running the repository's code.
     */
    readonly staticSite?: StaticSiteBuildInput | undefined
    /** The compose file the service named (`deploy/docker-compose.yml`). */
    readonly composeFile?: string | undefined
    /** Compose profiles to activate when building/realizing the stack. */
    readonly composeProfiles?: readonly string[] | undefined
    /** C10: the supply-chain policy the publisher applies after the build. */
    readonly supplyChain?: SupplyChainPolicy | undefined
}

export type StaticSiteBuildInput = {
    /** Shell command that produces the publish directory (e.g. `bun install && bun run build`). */
    readonly buildCommand?: string | undefined
    /** Directory the build writes, relative to the context. Defaults to `dist`. */
    readonly outputDir?: string | undefined
    /**
     * Directory index document and the SPA fallback target. Defaults to
     * `index.html`.
     */
    readonly indexFile?: string | undefined
    /** File in the publish directory served for a 404 (e.g. `404.html`). */
    readonly errorPage?: string | undefined
    /** Toolchain image the build command runs in. Defaults to `node:22-alpine`. */
    readonly buildImage?: string | undefined
    /** Serve `indexFile` for unknown paths. Defaults to true. */
    readonly spaFallback?: boolean | undefined
    /** Canonical trailing slash. Defaults to `ignore`. */
    readonly trailingSlash?: 'always' | 'never' | 'ignore' | undefined
    /** Serve `/about` from `/about.html`. Defaults to false. */
    readonly cleanUrls?: boolean | undefined
    /** Cache-Control for the default and `/assets/` response classes. */
    readonly cacheControl?:
        | {
              readonly default?: string | undefined
              readonly assets?: string | undefined
          }
        | undefined
    /** Global response headers. */
    readonly headers?: Readonly<Record<string, string>> | undefined
    /** Exact-path redirects served before the SPA fallback. */
    readonly redirects?:
        | readonly {
              readonly from: string
              readonly to: string
              readonly status: 301 | 302 | 307 | 308
          }[]
        | undefined
}

/**
 * What a strategy produced.
 *
 * `image` is `null` for builders whose artifact is not a single image — a compose
 * project, for instance, where the runtime is addressed by project name. The caller
 * treats `null` as "defer to the project/compose runtime", which is exactly what the
 * old inline code did for `docker_compose`.
 */
export type BuilderStrategyResult = {
    readonly image: string | null
}
