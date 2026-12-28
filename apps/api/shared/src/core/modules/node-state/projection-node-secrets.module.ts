import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule } from '../../../config/env/env.module'
import { PlatformSecret } from '../auth/orpc/secrets'

import { NodeSecretsProjectionReader } from './node-secrets-projection'
import { nodeSecretsProjectionReaderProvider } from './projection-node-secrets.providers'
import { ProjectionPlatformSecret } from './projection-platform-secret'
import { ProjectionPurposeSecrets } from './projection-purpose-secrets'
import { PurposeSecrets } from './purpose-secrets'

export const ProjectionNodeSecretsModule = createGlobalModule({
    imports: [EnvModule],
    providers: [
        nodeSecretsProjectionReaderProvider,
        {
            provide: PlatformSecret,
            useFactory: (projection: NodeSecretsProjectionReader) =>
                new ProjectionPlatformSecret(projection),
            inject: [NodeSecretsProjectionReader],
        },
        {
            provide: PurposeSecrets,
            useFactory: (projection: NodeSecretsProjectionReader) =>
                new ProjectionPurposeSecrets(projection),
            inject: [NodeSecretsProjectionReader],
        },
    ],
    exports: [NodeSecretsProjectionReader, PlatformSecret, PurposeSecrets],
})
