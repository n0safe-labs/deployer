import { PLATFORM_SERVICE_CATALOG } from '../catalog/services'
import {
    PLATFORM_IMAGE_KEYS,
    imageVersion,
    type ImageRef,
    type ImageSource,
    type PlatformImageKey,
    type PlatformImages,
} from '../manifest/manifest'

/**
 * The production Dockerfiles a local build uses. The same files the registry images are
 * built from, so local is a build of the release, not a different application.
 */
export const DEFAULT_LOCAL_BUILD_DOCKERFILES = [
    'infra/docker/builder/api/Dockerfile.api.prod',
    'infra/docker/builder/setup/Dockerfile.setup.prod',
    'infra/docker/builder/dashboard/Dockerfile.dashboard.prod',
    'infra/docker/builder/doc/Dockerfile.doc.build-time.prod',
    'infra/docker/builder/node-agent/Dockerfile.svc-node-agent',
    'infra/docker/scanner-runner/Dockerfile',
] as const

/** Every variable the existing Compose stack reads for a platform image, per manifest key. */
export const PLATFORM_IMAGE_ENV: Readonly<
    Record<PlatformImageKey, readonly string[]>
> = {
    orchestrator: ['DEPLOYER_SVC_ORCHESTRATOR_IMAGE'],
    setup: ['DEPLOYER_SETUP_IMAGE'],
    bff: ['DEPLOYER_BFF_IMAGE'],
    health: ['DEPLOYER_SVC_HEALTH_IMAGE'],
    identity: ['DEPLOYER_SVC_IDENTITY_IMAGE'],
    project: ['DEPLOYER_SVC_PROJECT_IMAGE'],
    fleet: ['DEPLOYER_SVC_FLEET_IMAGE'],
    runtime: ['DEPLOYER_SVC_RUNTIME_IMAGE'],
    jobs: ['DEPLOYER_SVC_JOBS_IMAGE'],
    agent: ['DEPLOYER_SVC_AGENT_IMAGE'],
    workerExecution: ['DEPLOYER_WORKER_EXECUTION_IMAGE'],
    workerDelivery: ['DEPLOYER_WORKER_DELIVERY_IMAGE'],
    workerMaintenance: ['DEPLOYER_WORKER_MAINTENANCE_IMAGE'],
    workerReconciliation: ['DEPLOYER_WORKER_RECONCILIATION_IMAGE'],
    web: ['MANAGED_WEB_APP_IMAGE', 'DEPLOYER_WEB_IMAGE'],
    doc: ['DEPLOYER_DOC_IMAGE'],
    nodeAgent: ['NODE_AGENT_IMAGE'],
    scannerRunner: ['DEPLOYER_SCANNER_RUNNER_IMAGE'],
}

/** Every variable the upgradeable services read for their own version, per manifest key. */
export const PLATFORM_IMAGE_VERSION_ENV: Readonly<
    Partial<Record<PlatformImageKey, string>>
> = Object.fromEntries(
    PLATFORM_SERVICE_CATALOG.map(
        (service) => [service.imageKey, service.versionEnv] as const
    )
)

/**
 * Compose services that own an `image:` and can be pulled/built by name. Producers exist
 * for every tier image plus orchestrator and node agent; `doc-prod` produces the doc image.
 */
const COMPOSE_BUILD_SERVICE: Readonly<Record<PlatformImageKey, string | null>> =
    {
        orchestrator: 'build-svc-orchestrator',
        setup: 'setup-prod',
        bff: 'build-svc-bff',
        health: 'build-svc-health',
        identity: 'build-svc-identity',
        project: 'build-svc-project',
        fleet: 'build-svc-fleet',
        runtime: 'build-svc-runtime',
        jobs: 'build-svc-jobs',
        agent: 'build-svc-agent',
        workerExecution: 'build-svc-worker-execution',
        workerDelivery: 'build-svc-worker-delivery',
        workerMaintenance: 'build-svc-worker-maintenance',
        workerReconciliation: 'build-svc-worker-reconciliation',
        web: 'build-svc-web',
        doc: 'doc-prod',
        nodeAgent: 'build-svc-node-agent',
        // No tracked compose service: the scanner image is built/pulled outside the stack.
        scannerRunner: null,
    }

/**
 * Pullable services. Setup has only a `build:` block (no `image:`), so the CLI pulls the
 * manifest's setup image and retags it to the Compose-generated name instead.
 */
const COMPOSE_PULL_SERVICE: Readonly<Record<PlatformImageKey, string | null>> =
    {
        ...COMPOSE_BUILD_SERVICE,
        setup: null,
    }

export type ComposeAction = 'pull' | 'build'

export type ComposeRelease = {
    readonly action: ComposeAction
    /** `docker compose <args>`; the caller supplies project/directory/`-f` first. */
    readonly args: readonly string[]
    readonly services: readonly string[]
    readonly env: Readonly<Record<string, string>>
    readonly warnings: readonly string[]
    /** Production Dockerfiles, for a `build`; empty for a `pull`. */
    readonly dockerfiles: readonly string[]
    /** `up -d --no-build` must follow a `pull`; a `build` already produced the images. */
    readonly noBuild: boolean
}

export type ComposeReleaseOptions = {
    readonly source: ImageSource
    readonly releaseVersion?: string
    readonly dockerfiles?: readonly string[]
}

/**
 * Projects a resolved image map onto the env vars and Compose command the tracked stacks
 * already understand. No Compose file is edited.
 */
export const toComposeRelease = (
    images: Readonly<PlatformImages>,
    options: ComposeReleaseOptions
): ComposeRelease => {
    const env: Record<string, string> = {}
    const warnings: string[] = []
    const action: ComposeAction =
        options.source === 'registry' ? 'pull' : 'build'
    const services: string[] = []

    for (const key of PLATFORM_IMAGE_KEYS) {
        const image: ImageRef = images[key]
        for (const variable of PLATFORM_IMAGE_ENV[key])
            env[variable] = image.ref
        const versionVariable = PLATFORM_IMAGE_VERSION_ENV[key]
        const version = imageVersion(images, key, options.releaseVersion)
        if (versionVariable !== undefined && version !== undefined)
            env[versionVariable] = version
        const service =
            action === 'pull'
                ? COMPOSE_PULL_SERVICE[key]
                : COMPOSE_BUILD_SERVICE[key]
        if (service !== null) services.push(service)
    }

    env.DEPLOYER_IMAGE_SOURCE = options.source
    if (options.releaseVersion !== undefined)
        env.DEPLOYER_RELEASE_VERSION = options.releaseVersion

    if (action === 'pull') {
        warnings.push(
            'setup has no image: in Compose; pull DEPLOYER_SETUP_IMAGE and retag it to <project>-setup-prod:latest before up --no-build'
        )
    } else {
        warnings.push(
            'setup-prod builds the Compose-generated setup tag; retag it to DEPLOYER_SETUP_IMAGE for status/upgrade reporting'
        )
    }
    if (images.scannerRunner.source === 'registry') {
        warnings.push(
            'scannerRunner has no Compose service; pull DEPLOYER_SCANNER_RUNNER_IMAGE separately'
        )
    } else {
        warnings.push(
            'scannerRunner has no Compose builder; build DEPLOYER_SCANNER_RUNNER_IMAGE with its production Dockerfile separately'
        )
    }

    const dockerfiles =
        action === 'build'
            ? (options.dockerfiles ?? DEFAULT_LOCAL_BUILD_DOCKERFILES)
            : []

    return {
        action,
        args: [action, ...services],
        services,
        env,
        warnings,
        dockerfiles,
        noBuild: action === 'pull',
    }
}
