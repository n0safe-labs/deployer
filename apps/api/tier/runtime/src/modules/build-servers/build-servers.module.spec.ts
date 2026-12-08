import { describe, expect, it } from 'vitest'

import { BuildServerProbe } from './build-server.probe'
import { BuildServerSelector } from './build-server.selector'
import { BuildServers } from './build-server.service'
import { BuildServerConfigStore } from './build-server.store'
import { BuildServersModule } from './build-servers.module'
import { RemoteBuildEngineCache } from './remote-build-engine-cache'

type Provider = {
    readonly provide?: unknown
    readonly useClass?: unknown
    readonly useFactory?: unknown
}

/**
 * The module's DI contract. The review that flagged this module asked for the
 * repo's `{ provide: Tag, useClass: Tag.live }` shape; a `useFactory: () => new
 * Tag.live()` would hide the class from Nest's metadata and is not the house
 * pattern.
 */
const providers =
    (Reflect.getMetadata('providers', BuildServersModule) as
        readonly Provider[] | undefined) ?? []

const providerFor = (token: unknown): Provider | undefined =>
    providers.find((entry) => entry.provide === token)

describe('BuildServersModule wiring', () => {
    it('provides every Effect service with its own live class', () => {
        for (const tag of [
            BuildServerConfigStore,
            BuildServerProbe,
            BuildServerSelector,
            BuildServers,
            RemoteBuildEngineCache,
        ]) {
            expect(providerFor(tag)).toEqual({
                provide: tag,
                useClass: tag.live,
            })
        }
    })

    it('exports the selector and store the deployment module consumes', () => {
        const exports =
            (Reflect.getMetadata('exports', BuildServersModule) as
                readonly unknown[] | undefined) ?? []
        expect(exports).toEqual(
            expect.arrayContaining([
                BuildServerConfigStore,
                BuildServerProbe,
                BuildServerSelector,
                BuildServers,
                RemoteBuildEngineCache,
            ])
        )
    })

    it('constructs the live classes with no arguments (the useClass path)', () => {
        expect(new BuildServerProbe.live()).toBeInstanceOf(
            BuildServerProbe.live
        )
        expect(new BuildServerSelector.live().inUse()).toBe(0)
        expect(new BuildServerConfigStore.live()).toBeInstanceOf(
            BuildServerConfigStore.live
        )
        expect(new BuildServers.live()).toBeInstanceOf(BuildServers.live)
        expect(new RemoteBuildEngineCache.live()).toBeInstanceOf(
            RemoteBuildEngineCache.live
        )
    })
})
