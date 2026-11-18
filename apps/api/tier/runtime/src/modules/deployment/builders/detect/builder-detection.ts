import { existsSync } from 'node:fs'
import path from 'node:path'

import type { DeploymentBuilderKind } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'

/**
 * DEPLOY-010 — what the checkout is, and which builder that implies.
 *
 * ── WHY A PRECEDENCE AND NOT A GUESS ──────────────────────────────────────
 * The deploy path had exactly ONE signal (a root `Dockerfile`) and recorded nothing about the
 * choice, so a Node or static repository without a Dockerfile failed with a sentence that named
 * none of the things that WERE there. Detection is ordered, first match wins, and the winning
 * signal is carried out as the `reason` so the build log and the sealed manifest can say WHY:
 *
 *   Dockerfile          the artifact is authored by the repository     → `dockerfile`
 *   compose file        a multi-container project                     → `docker_compose`
 *   railpack config     explicit Railpack intent                      → `railpack`
 *   nixpacks config     explicit Nixpacks intent                      → `nixpacks`
 *   language manifest   the toolchain must detect the build plan      → `nixpacks`
 *   index.html          nothing to compile, and no `static` builder   → unsupported, with the reason
 *
 * A Dockerfile beats a compose file on purpose: a repo that ships both is normally one service
 * built from it, and deploying the whole stack is an explicit choice.
 *
 * Only the ROOT of the build context is read. `dockerfilePath`/`buildContext` remain the
 * operator's overrides, and a Dockerfile in a sub-directory is selected explicitly, not guessed.
 */
export type BuilderDetection =
    | {
          readonly kind: 'builder'
          readonly builder: DeploymentBuilderKind
          /** The file (and language, when one was recognised) that decided it. */
          readonly reason: string
      }
    | {
          /**
           * A signal nothing can build yet — a static site. Reported separately rather than mapped
           * onto a builder: `static` is not a `DeploymentBuilderKind` (DEPLOY-039 has the runner).
           */
          readonly kind: 'unsupported'
          readonly reason: string
      }

/**
 * A resolved builder plus why it was resolved. `source` separates an operator's choice from one
 * this module detected and from one the deployment plan normalised (custom commands, prebuilt image).
 */
export type BuilderSelection = {
    readonly builder: DeploymentBuilderKind
    readonly reason: string
    readonly source: 'configured' | 'detected' | 'plan'
}

const COMPOSE_FILES = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
] as const

/** Railpack before Nixpacks: a repo carrying both configs is asking for the newer generator. */
const RAILPACK_FILES = ['railpack.toml', 'railpack.json'] as const
const NIXPACKS_FILES = ['nixpacks.toml', 'nixpacks.json'] as const

const LANGUAGE_MANIFESTS = [
    { file: 'package.json', language: 'Node.js' },
    { file: 'requirements.txt', language: 'Python' },
    { file: 'pyproject.toml', language: 'Python' },
    { file: 'Pipfile', language: 'Python' },
    { file: 'go.mod', language: 'Go' },
    { file: 'Cargo.toml', language: 'Rust' },
    { file: 'composer.json', language: 'PHP' },
    { file: 'Gemfile', language: 'Ruby' },
] as const

const STATIC_FILES = ['index.html'] as const

/**
 * The builder implied by the checkout, `null` when the repository shows no buildable signal, or an
 * `unsupported` result when it shows one nothing can run yet.
 *
 * Both non-builder outcomes are caller-visible: the artifact builder turns them into an actionable
 * refusal naming what was found (or what it looked for), instead of falling through to a runner.
 */
export function detectBuilder(
    buildContextPath: string
): BuilderDetection | null {
    const has = (file: string): boolean =>
        existsSync(path.join(buildContextPath, file))

    if (has('Dockerfile')) {
        return {
            kind: 'builder',
            builder: 'dockerfile',
            reason: 'Dockerfile found at the repository root',
        }
    }

    const composeFile = COMPOSE_FILES.find(has)
    if (composeFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'docker_compose',
            reason: `Compose file '${composeFile}' found at the repository root`,
        }
    }

    const railpackFile = RAILPACK_FILES.find(has)
    if (railpackFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'railpack',
            reason: `Railpack config '${railpackFile}' found at the repository root`,
        }
    }

    const nixpacksFile = NIXPACKS_FILES.find(has)
    if (nixpacksFile !== undefined) {
        return {
            kind: 'builder',
            builder: 'nixpacks',
            reason: `Nixpacks config '${nixpacksFile}' found at the repository root`,
        }
    }

    const manifest = LANGUAGE_MANIFESTS.find((entry) => has(entry.file))
    if (manifest !== undefined) {
        return {
            kind: 'builder',
            builder: 'nixpacks',
            reason: `${manifest.language} project (${manifest.file}) with no Dockerfile; a buildpack toolchain has to detect its plan`,
        }
    }

    const staticFile = STATIC_FILES.find(has)
    if (staticFile !== undefined) {
        return {
            kind: 'unsupported',
            reason: `Detected a static site (${staticFile} at the repository root), but no builder can serve it yet: 'static' is not a deployment builder and its runtime runner is not implemented (DEPLOY-039). Add a Dockerfile (nginx, for instance) or deploy the files behind one.`,
        }
    }

    return null
}
