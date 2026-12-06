import { Context } from 'effect'

import type {
    DockerImageScannerResult,
    DockerVulnerabilityEntry,
} from '@deployer/contracts-entities'

/**
 * FEAT-067: the image scanner the execution workflow evaluates before a rollout.
 *
 * The workflow is a plain factory over Promise-shaped collaborators, so this is the
 * *shape* it receives (not an Effect requirement): the module binds the tag to the Docker
 * facade, and the facade keeps the scanner, the engine and the persisted cache where they
 * belong. `scanImage` resolves the reference to the engine's identity, reuses a persisted
 * scan for it when one exists, and only otherwise runs Trivy/Grype/Dive.
 */
export type DeploymentImageScanResult = {
    readonly vulnerabilities: readonly DockerVulnerabilityEntry[]
    readonly scanSummary: {
        readonly scannedAt: string
        readonly totalFindings: number
        readonly scanners: readonly DockerImageScannerResult[]
        readonly cached: boolean
    } | null
}

export type DeploymentImageScanPortShape = {
    scanImage(image: string): Promise<DeploymentImageScanResult>
}

export class DeploymentImageScanPort extends Context.Service<
    DeploymentImageScanPort,
    DeploymentImageScanPortShape
>()('runtime/DeploymentImageScanPort') {}
