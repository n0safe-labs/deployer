import { Global, Module, type DynamicModule } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'

import { EffectRuntime } from './effect-runtime/effect-runtime'

/**
 * Zero-configuration Effect runtime for NestJS.
 *
 * Import once in the root module. Every provider registered under a `Context.Service` token is
 * automatically available inside Effect programs, including the services an `EffectLayer` built: those
 * are ordinary Effect-keyed providers, so nothing extra is needed here.
 *
 * There is no `forRoot({ layers })`. A package that owns a Layer declares an `EffectLayer`
 * (`defineEffectLayer`) and a module registers it with `providers: [XLayer]`; a process-wide layer goes
 * in a `createGlobalModule`. Both keep the layer module-scoped and the `yield*` checks intact, which a
 * contributed `unknown[]` could not.
 */
@Global()
@Module({
    imports: [DiscoveryModule],
    providers: [EffectRuntime],
    exports: [EffectRuntime],
})
export class EffectRuntimeModule {
    static forRoot(): DynamicModule {
        return {
            module: EffectRuntimeModule,
            global: true,
            imports: [DiscoveryModule],
            providers: [EffectRuntime],
            exports: [EffectRuntime],
        }
    }
}
