import { Layer } from 'effect'

import { defineEffectLayer } from '@n0safe-labs/effect-core'

import { DockerClient } from './client/docker-client'
import { DockerEngine } from './engine/docker-engine'
import { PostgresProvisioner } from './provisioning/postgres'
import {
    ScannerConfigService,
    ScannerEngineAccessService,
    ScannerPool,
} from './scanning/scanner-pool'

/**
 * What the host decides, and the package builds over it.
 *
 * `DockerClient` is the resolved connection; `ScannerConfigService` / `ScannerEngineAccessService`
 * are the scanner image and the endpoint a scanner container must reach. All three are values the
 * host derives from ITS environment, so they are `requires` — the package never reads an env var.
 */
const DockerServicesLive = Layer.mergeAll(
    PostgresProvisioner.Live,
    ScannerPool.Live
).pipe(Layer.provideMerge(DockerEngine.Live))

/**
 * Every docker service an API host drives, as one value to register.
 *
 * `provideMerge` builds the engine once and makes it visible to the provisioner and the pool while
 * keeping it in the result: `Layer.provide` on each would build a second engine over the same client.
 */
export const DockerLayer = defineEffectLayer({
    name: 'Docker',
    layer: DockerServicesLive,
    provides: [DockerEngine, PostgresProvisioner, ScannerPool],
    requires: [DockerClient, ScannerConfigService, ScannerEngineAccessService],
})

/**
 * The engine alone, for a host that drives Docker but never scans or provisions (the setup app).
 * Its own definition rather than a `Pick`: the metadata must describe exactly what it builds.
 */
export const DockerEngineLayer = defineEffectLayer({
    name: 'DockerEngine',
    layer: DockerEngine.Live,
    provides: [DockerEngine],
    requires: [DockerClient],
})
