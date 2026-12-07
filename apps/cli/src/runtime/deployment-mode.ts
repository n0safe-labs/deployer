import { Context } from 'effect'

import {
    configForEnvironment,
    type ConfigOrigin,
    type DeployerConfig,
    type DeployerEndpoints,
    type DeployerEnvironment,
    type ImageSource,
    type LocalStack,
    type ReleaseChannel,
} from './config'

export type DeploymentModeReport = {
    readonly environment: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly origin: ConfigOrigin
    readonly endpoints: DeployerEndpoints
    readonly releaseVersion?: string
    readonly localStack?: LocalStack
}

export type DeploymentModeOverrides = {
    readonly env?: DeployerEnvironment
    readonly imageSource?: ImageSource
    readonly api?: string
    readonly orchestrator?: string
    readonly setupUrl?: string
    readonly relay?: string
    readonly registry?: string
}

export type DeploymentModeShape = {
    readonly environment: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly origin: ConfigOrigin
    readonly endpoints: DeployerEndpoints
    readonly timeouts: DeployerConfig['timeouts']
    /** Signed-release inputs and extension flags; never printed. */
    readonly release: {
        readonly manifestUrl?: string
        readonly publicKey?: string
        readonly channel?: ReleaseChannel
        readonly version?: string
        readonly allowLocalBuild: boolean
        readonly allowTagDeploy: boolean
    }
    /** The node state directory: where local.db and diagnostics live. */
    readonly dataPath: string
    /** Called once by `EffectCommandRunner.run` with the parsed global flags. */
    readonly apply: (overrides: DeploymentModeOverrides) => void
    readonly report: () => DeploymentModeReport
}

class DeploymentModeImpl implements DeploymentModeShape {
    environment: DeployerEnvironment
    imageSource: ImageSource
    origin: ConfigOrigin
    endpoints: DeployerEndpoints
    timeouts: DeployerConfig['timeouts']
    release: {
        readonly manifestUrl?: string
        readonly publicKey?: string
        readonly channel?: ReleaseChannel
        readonly version?: string
        readonly allowLocalBuild: boolean
        readonly allowTagDeploy: boolean
    }
    dataPath: string

    constructor(private readonly config: DeployerConfig) {
        this.environment = config.environment
        this.imageSource = config.imageSource
        this.origin = config.origin
        this.endpoints = config.endpoints
        this.timeouts = config.timeouts
        this.release = {
            ...(config.releaseManifestUrl === undefined
                ? {}
                : { manifestUrl: config.releaseManifestUrl }),
            ...(config.releasePublicKey === undefined
                ? {}
                : { publicKey: config.releasePublicKey }),
            ...(config.releaseChannel === undefined
                ? {}
                : { channel: config.releaseChannel }),
            ...(config.releaseVersion === undefined
                ? {}
                : { version: config.releaseVersion }),
            allowLocalBuild: config.rawEnv.DEPLOYER_ALLOW_LOCAL_BUILD === '1',
            allowTagDeploy: config.rawEnv.DEPLOYER_ALLOW_TAG_DEPLOY === '1',
        }
        this.dataPath = config.stateDir
    }

    apply(overrides: DeploymentModeOverrides): void {
        if (
            overrides.env === undefined &&
            overrides.imageSource === undefined &&
            overrides.api === undefined &&
            overrides.orchestrator === undefined &&
            overrides.setupUrl === undefined &&
            overrides.relay === undefined &&
            overrides.registry === undefined
        ) {
            return
        }

        if (overrides.env !== undefined) {
            const profile = configForEnvironment(this.config, overrides.env)
            this.environment = profile.environment
            this.endpoints = profile.endpoints
            this.timeouts = profile.timeouts
            this.imageSource = overrides.imageSource ?? profile.imageSource
            this.origin = 'flag'
        }

        if (overrides.imageSource !== undefined) {
            this.imageSource = overrides.imageSource
            this.origin = 'flag'
        }

        if (
            overrides.api !== undefined ||
            overrides.orchestrator !== undefined ||
            overrides.setupUrl !== undefined ||
            overrides.relay !== undefined ||
            overrides.registry !== undefined
        ) {
            this.endpoints = {
                ...this.endpoints,
                ...(overrides.api === undefined
                    ? {}
                    : { bffUrl: overrides.api }),
                ...(overrides.orchestrator === undefined
                    ? {}
                    : { orchestratorUrl: overrides.orchestrator }),
                ...(overrides.setupUrl === undefined
                    ? {}
                    : { setupUiUrl: overrides.setupUrl }),
                ...(overrides.relay === undefined
                    ? {}
                    : { relayUrl: overrides.relay }),
                ...(overrides.registry === undefined
                    ? {}
                    : { registryUrl: overrides.registry }),
            }
            this.origin = 'flag'
        }
    }

    report(): DeploymentModeReport {
        return {
            environment: this.environment,
            imageSource: this.imageSource,
            origin: this.origin,
            endpoints: this.endpoints,
            ...(this.config.releaseVersion === undefined
                ? {}
                : { releaseVersion: this.config.releaseVersion }),
            ...(this.config.localStack === undefined
                ? {}
                : { localStack: this.config.localStack }),
        }
    }
}

/** Process-scoped mode: one command per process, applied once by the runner. */
export class DeploymentMode extends Context.Service<
    DeploymentMode,
    DeploymentModeShape
>()('cli/DeploymentMode') {
    static readonly live = DeploymentModeImpl
}
