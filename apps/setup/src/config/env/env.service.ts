import { ConfigService } from '@nestjs/config'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { Environment, type EnvironmentShape } from '@deployer/environment'

import { setupEnvSchema, type SetupEnv } from './env.schema'

/**
 * The setup app's environment, as the `@deployer/environment` Effect service bound to the setup app's contract.
 *
 * WHY AN ABSTRACT CLASS AND NOT A TYPE ALIAS
 * A type alias is erased at compile time, so Nest would receive `Object` as the DI token and
 * injection would fail. The abstract class is the runtime token; the merged interface gives it the
 * shape's members, so every injection site is typed by `SetupEnv` without repeating the parameter.
 * Nest provides the shape under this token directly (`setupEnvironmentProvider`), there is no wrapper.
 */
/* eslint-disable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging -- the declaration merge below is how the DI token gets the schema's members; TS does not verify it, which is the accepted trade-off here */
export abstract class EnvService {}
export interface EnvService extends EnvironmentShape<SetupEnv> {}
/* eslint-enable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging */

/** The `ConfigModule` has merged the `.env` files into its store; the schema validates what it reads. */
export const setupEnvironmentProvider = {
    provide: EnvService,
    useFactory: (config: ConfigService): EnvService =>
        runSyncUnwrapped(
            Environment.validate(setupEnvSchema, {
                read: (key) => config.get(key),
                all: () => ({ ...process.env }),
            })
        ),
    inject: [ConfigService],
}
