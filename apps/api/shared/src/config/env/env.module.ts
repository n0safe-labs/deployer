import * as fs from 'node:fs'
import * as path from 'node:path'

import { ConfigModule } from '@nestjs/config'

import { apiEnvSchema, productionImageProblems } from '@deployer/env'
import { withSecretFiles } from '@deployer/environment'
import { createModuleContext } from '@deployer/nest-effect'

import {
    apiEnvironmentEffectProvider,
    apiEnvironmentProvider,
    EnvService,
} from './env.service'

// Re-exported so `@/config/env/env.module` is the ONE import path for both the
// module and its service, matching how consumers already write it.
export { ApiEnvironment, EnvService } from './env.service'

/**
 * The API's environment module.
 *
 * `ConfigModule` loads the `.env` files (the working directory's and the repo root's, which covers
 * running from an app directory and from the root) and validates them once through the API's own
 * contract, `apiEnvSchema`, so a malformed environment fails at boot with the schema's message.
 * The Effect environment is then provided under the `EnvService` token.
 *
 * A production boot also refuses an unpinned platform image (NET-045): the agent and door images are
 * chosen here, so a `:dev` tag would otherwise reach every node of the release.
 */
export class EnvModule extends createModuleContext({
    imports: [
        ConfigModule.forRoot({
            validate: (env) => {
                const parsed = apiEnvSchema.parse(withSecretFiles(env))
                const imageProblems = productionImageProblems(parsed)
                if (imageProblems.length > 0) {
                    throw new Error(
                        `Unpinned platform image: ${imageProblems.join('; ')}`
                    )
                }
                return parsed as Record<string, unknown>
            },
            isGlobal: true,
            envFilePath: [
                path.resolve(process.cwd(), '.env'),
                path.resolve(
                    process.cwd(),
                    '..',
                    '..',
                    '..',
                    '..',
                    '..',
                    '.env'
                ),
            ].filter((p) => fs.existsSync(p)),
            ignoreEnvFile: false,
            expandVariables: true,
            cache: true,
        }),
    ],
    providers: [apiEnvironmentProvider, apiEnvironmentEffectProvider],
    exports: [EnvService, apiEnvironmentEffectProvider, ConfigModule],
}) {}
