import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type {
    SupplyChainEvidence,
    SupplyChainPolicy,
} from '@deployer/contracts-entities'
import {
    buildImageSpdxDocument,
    cosignVerifyArgs,
    cosignVerifyAttestationArgs,
    packageCountOf,
    parseCosignOutput,
    sbomDigest,
    supplyChainRefusal,
    syftArgs,
    type DockerEngineShape,
} from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { fromAbortable } from '@n0safe-labs/effect-core'

const execFileAsync = promisify(execFile)

export type SupplyChainCommandResult = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

/** Injectable so a spec can answer syft/cosign without installing them. */
export type SupplyChainCommandRunner = (
    command: string,
    args: readonly string[]
) => Promise<SupplyChainCommandResult>

const runCommand: SupplyChainCommandRunner = async (command, args) => {
    try {
        const result = await execFileAsync(command, [...args], {
            timeout: 120_000,
            maxBuffer: 16 * 1024 * 1024,
        })
        return {
            code: 0,
            stdout: result.stdout,
            stderr: result.stderr,
        }
    } catch (cause) {
        const error = cause as {
            code?: number | string
            stdout?: string
            stderr?: string
            message?: string
        }
        // A missing tool is a STATUS, not an exception: the policy decides what it means.
        if (error.code === 'ENOENT') {
            return {
                code: 127,
                stdout: '',
                stderr: `${command} is not installed on this node`,
            }
        }
        return {
            code: typeof error.code === 'number' ? error.code : 1,
            stdout: error.stdout ?? '',
            stderr: error.stderr ?? error.message ?? String(cause),
        }
    }
}

const truncate = (value: string, limit = 500): string =>
    value.length <= limit ? value : `${value.slice(0, limit)}…`

const imageFileName = (image: string): string =>
    image.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120)

type SbomResult = SupplyChainEvidence['sbom']

type CosignResult = SupplyChainEvidence['cosign']

/**
 * Generates/persists the SBOM and verifies cosign evidence for one built image.
 *
 * It is a plain collaborator (like `RegistryPublisher`), not an Effect tag: the publisher
 * already holds the engine and the recorder, and the policy travels with the build. The
 * command runner is a constructor argument with a default so a spec never needs syft.
 */
export class ImageSupplyChain {
    constructor(
        private readonly engine: Pick<DockerEngineShape, 'images'>,
        private readonly run: SupplyChainCommandRunner = runCommand,
        private readonly env: Readonly<
            Record<string, string | undefined>
        > = process.env,
        private readonly write: typeof writeFile = writeFile,
        private readonly makeDir: typeof mkdir = mkdir
    ) {}

    verify(input: {
        readonly deploymentId: string
        readonly serviceId: string
        readonly image: string
        readonly digest: string
        readonly policy: SupplyChainPolicy
        /** True when the image never left this daemon: cosign verifies the local image id. */
        readonly localImage?: boolean
    }): Effect.Effect<
        {
            readonly evidence: SupplyChainEvidence
            readonly document: Record<string, unknown> | null
        },
        RuntimeInvalid
    > {
        const engine = this.engine
        const generateSbom = (
            args: Parameters<ImageSupplyChain['generateSbom']>[0]
        ) => this.generateSbom(args)
        const verifyCosign = (
            image: string,
            digest: string,
            policy: SupplyChainPolicy,
            localImage: boolean
        ) => this.verifyCosign(image, digest, policy, localImage)
        return Effect.gen(function* () {
            const policy = input.policy
            const verifiedAt = new Date().toISOString()
            if (!policy.enabled) {
                return {
                    evidence: {
                        policy,
                        sbom: skippedSbom('supply-chain policy is disabled'),
                        cosign: skippedCosign(
                            'supply-chain policy is disabled'
                        ),
                        verifiedAt,
                    },
                    document: null,
                }
            }
            const inspected = yield* engine.images.inspect(input.image).pipe(
                Effect.map((info) => ({
                    created: info.Created,
                    labels: info.Config.Labels,
                })),
                Effect.catch(() =>
                    Effect.succeed({
                        created: verifiedAt,
                        labels: {},
                    })
                )
            )
            const sbom = yield* generateSbom({
                image: input.image,
                digest: input.digest,
                created: inspected.created,
                labels: inspected.labels,
                policy,
            })
            const cosign = yield* verifyCosign(
                input.image,
                input.digest,
                policy,
                input.localImage === true
            )
            const evidence: SupplyChainEvidence = {
                policy,
                sbom: sbom.result,
                cosign,
                verifiedAt,
            }
            const refusal = supplyChainRefusal(policy, evidence)
            if (refusal !== null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: refusal })
                )
            }
            if (policy.cosign === 'warn' && cosign.status !== 'verified') {
                yield* Effect.logWarning(
                    `Image ${input.image} was not cosign-verified (${cosign.status}): ${cosign.detail ?? 'no detail'}`
                )
            }
            if (
                policy.sbom === 'optional' &&
                sbom.result.status !== 'generated'
            ) {
                yield* Effect.logWarning(
                    `Image ${input.image} has no persisted SBOM: ${sbom.result.reason ?? 'unknown reason'}`
                )
            }
            return {
                evidence,
                document: isRecord(sbom.document) ? sbom.document : null,
            }
        })
    }

    private generateSbom(input: {
        readonly image: string
        readonly digest: string
        readonly created: string
        readonly labels: Readonly<Record<string, string>>
        readonly policy: SupplyChainPolicy
    }): Effect.Effect<{
        readonly result: SbomResult
        readonly document: unknown
    }> {
        const run = this.run
        const env = this.env
        const writeSbom = this.write
        const makeDir = this.makeDir
        return Effect.gen(function* () {
            if (input.policy.sbom === 'off') {
                return {
                    result: skippedSbom('SBOM generation is off'),
                    document: null,
                }
            }
            const syft = yield* Effect.promise(() =>
                run('syft', syftArgs(input.image))
            )
            let document: unknown
            let generator = 'syft'
            let reason: string | null = null
            if (syft.code === 0) {
                try {
                    document = JSON.parse(syft.stdout)
                } catch {
                    reason = 'syft produced unreadable JSON'
                }
            } else {
                reason =
                    syft.code === 127
                        ? 'syft is not installed'
                        : truncate(syft.stderr)
            }
            if (document === undefined) {
                // Honest fallback: the image identity is real, the package inventory is absent.
                document = buildImageSpdxDocument(input)
                generator = 'image-inspect'
            }
            const digest = sbomDigest(document)
            const directoryConfig = env.DEPLOYER_SBOM_DIR?.trim()
            const directory =
                directoryConfig !== undefined && directoryConfig !== ''
                    ? directoryConfig
                    : path.join(process.cwd(), '.deployer', 'sbom')
            const file = path.join(
                directory,
                `${imageFileName(input.image)}-${digest.slice(0, 12)}.spdx.json`
            )
            const persisted = yield* fromAbortable(
                async () => {
                    await makeDir(directory, { recursive: true })
                    await writeSbom(
                        file,
                        `${JSON.stringify(document, null, 2)}\n`,
                        'utf8'
                    )
                    return true
                },
                (cause) =>
                    cause instanceof Error ? cause.message : String(cause)
            ).pipe(
                Effect.map(() => ({ ok: true as const, reason: null })),
                Effect.catch((failure) =>
                    Effect.succeed({ ok: false as const, reason: failure })
                )
            )
            if (!persisted.ok) {
                return {
                    result: {
                        status: 'failed',
                        format: 'spdx-json',
                        digest,
                        path: null,
                        generator,
                        packageCount: packageCountOf(document),
                        reason: `SBOM could not be persisted at ${file}: ${persisted.reason}`,
                    },
                    document,
                }
            }
            return {
                result: {
                    status: 'generated',
                    format: 'spdx-json',
                    digest,
                    path: file,
                    generator,
                    packageCount: packageCountOf(document),
                    reason,
                },
                document,
            }
        })
    }

    private verifyCosign(
        image: string,
        digest: string,
        policy: SupplyChainPolicy,
        localImage: boolean
    ): Effect.Effect<CosignResult> {
        const run = this.run
        return Effect.gen(function* () {
            if (policy.cosign === 'off') {
                return skippedCosign('cosign verification is off')
            }
            const reference = localImage
                ? image
                : digest.startsWith('sha256:')
                  ? `${image.split('@')[0] ?? image}@${digest}`
                  : image
            const checkedAt = new Date().toISOString()
            const [signature, attestation] = yield* Effect.all(
                [
                    Effect.promise(() =>
                        run(
                            'cosign',
                            cosignVerifyArgs(reference, policy, localImage)
                        )
                    ),
                    Effect.promise(() =>
                        run(
                            'cosign',
                            cosignVerifyAttestationArgs(
                                reference,
                                policy,
                                localImage
                            )
                        )
                    ),
                ],
                { concurrency: 2 }
            )
            const signatureOutcome = outcomeOf(signature)
            const attestationOutcome = outcomeOf(attestation)
            const unavailable =
                signature.code === 127 || attestation.code === 127
            const status: CosignResult['status'] =
                signatureOutcome === 'verified' &&
                attestationOutcome === 'verified'
                    ? 'verified'
                    : unavailable
                      ? 'unavailable'
                      : 'failed'
            const detail =
                status === 'verified'
                    ? null
                    : [
                          signatureOutcome === 'verified'
                              ? null
                              : `signature: ${describeOutcome(signature, signatureOutcome)}`,
                          attestationOutcome === 'verified'
                              ? null
                              : `attestation: ${describeOutcome(attestation, attestationOutcome)}`,
                      ]
                          .filter((entry): entry is string => entry !== null)
                          .join('; ')
            return {
                status,
                signature: signatureOutcome,
                attestation: attestationOutcome,
                detail: detail === '' ? null : detail,
                checkedAt,
            }
        })
    }
}

type CosignOutcome = CosignResult['signature']

function outcomeOf(result: SupplyChainCommandResult): CosignOutcome {
    if (result.code === 127) return 'unavailable'
    if (result.code !== 0) return 'failed'
    return parseCosignOutput(result.stdout).ok ? 'verified' : 'failed'
}

function describeOutcome(
    result: SupplyChainCommandResult,
    outcome: CosignOutcome
): string {
    if (outcome === 'verified') return 'verified'
    if (result.code === 127) return truncate(result.stderr)
    const parsed = parseCosignOutput(result.stdout)
    return truncate(
        parsed.detail ??
            (result.stderr !== ''
                ? result.stderr
                : `exit ${String(result.code)}`)
    )
}

function skippedSbom(reason: string): SbomResult {
    return {
        status: 'skipped',
        format: 'spdx-json',
        digest: null,
        path: null,
        generator: 'none',
        packageCount: 0,
        reason,
    }
}

function skippedCosign(reason: string): CosignResult {
    return {
        status: 'skipped',
        signature: 'skipped',
        attestation: 'skipped',
        detail: reason,
        checkedAt: null,
    }
}
