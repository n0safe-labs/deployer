import { createHash, generateKeyPairSync } from 'node:crypto'

import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { Ed25519BuildAttestationSigner } from './build-attestation-signer'
import { BuildSandboxController } from './build-sandbox.controller'
import {
    BuildAttestationSignerPort,
    BuildSandboxClockPort,
} from './build-sandbox.ports'
import { BuildSandboxRepository } from './build-sandbox.repository'
import { BuildSandboxPool } from './build-sandbox.service'

function loadBuildSigner(): Ed25519BuildAttestationSigner {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime attestation key, not a build input
    const configured = process.env.DEPLOYER_BUILD_ATTESTATION_PRIVATE_KEY_PEM
    if (configured !== undefined && configured.trim().length > 0) {
        const privateKeyPem = configured.replace(/\\n/g, '\n').trim()
        const publicKeyPem =
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime attestation key, not a build input
            process.env.DEPLOYER_BUILD_ATTESTATION_PUBLIC_KEY_PEM
        const signerKeyId =
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime attestation key id, not a build input
            process.env.DEPLOYER_BUILD_ATTESTATION_SIGNER_KEY_ID?.trim() ??
            createHash('sha256').update(privateKeyPem).digest('hex')
        return new Ed25519BuildAttestationSigner({
            signerKeyId,
            privateKeyPem,
            ...(publicKeyPem === undefined || publicKeyPem.trim() === ''
                ? {}
                : {
                      publicKeyPem: publicKeyPem.replace(/\\n/g, '\n').trim(),
                  }),
        })
    }
    const pair = generateKeyPairSync('ed25519')
    const publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' })
    const privateKeyPem = pair.privateKey.export({
        type: 'pkcs8',
        format: 'pem',
    })
    const signerKeyId = createHash('sha256')
        .update(pair.publicKey.export({ type: 'spki', format: 'der' }))
        .digest('hex')
    return new Ed25519BuildAttestationSigner({
        signerKeyId,
        privateKeyPem,
        publicKeyPem,
    })
}

/**
 * I07 F5 — isolated rootless build sandbox pool: builder registration,
 * capability/capacity selection, fenced job dispatch and signed attestations.
 *
 * The attestation signer reads `DEPLOYER_BUILD_ATTESTATION_PRIVATE_KEY_PEM`
 * (and optional public key/key id) when configured; without it the process
 * generates an ephemeral Ed25519 key so the API is live but attestations are
 * not portable across restarts.
 */
export class BuildSandboxModule extends createModuleContext(
    {
        imports: [DatabaseModule, RuntimeDatabaseModule],
        controllers: [BuildSandboxController],
        providers: [
            { provide: RuntimeDb, useValue: RuntimeDb.live },
            {
                provide: BuildSandboxClockPort,
                useClass: BuildSandboxClockPort.live,
            },
            {
                provide: BuildAttestationSignerPort,
                useFactory: () => loadBuildSigner(),
            },
            {
                provide: BuildSandboxRepository,
                useClass: BuildSandboxRepository.live,
            },
            { provide: BuildSandboxPool, useClass: BuildSandboxPool.live },
        ],
        exports: [BuildSandboxPool],
    },
    BuildSandboxPool,
    BuildSandboxRepository,
    BuildSandboxClockPort,
    BuildAttestationSignerPort,
    RuntimeDb
) {}
