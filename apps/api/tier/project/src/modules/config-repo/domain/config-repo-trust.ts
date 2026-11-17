import type { ConfigCommitTrust } from '@deployer/project-contracts'

import type { ConfigRepoCommitInfo } from '../services/config-repo-git'

/** The trust policy, read from the environment once per operation. */
export type ConfigRepoTrustPolicy = {
    trustedSigners: string[]
    trustedAuthors: string[]
    allowUntrusted: boolean
}

const normalize = (value: string): string => value.trim().toLowerCase()

const stripSignaturePrefix = (value: string): string =>
    normalize(value).replace(/^sha256:/, '')

/**
 * Who may move the desired-state head (FEAT-160).
 *
 * Rules, in order:
 *  1. a commit with a GOOD signature whose signer is in `trustedSigners`;
 *  2. otherwise, a commit whose author email is in `trustedAuthors`;
 *  3. otherwise, only when `allowUntrusted` is explicitly enabled.
 *
 * A BAD or unknown signature is never accepted by rule 1 — `%G?` must be `G`.
 * "No policy configured" therefore means "nothing is trusted", which is the
 * only safe default for a repository that can rewrite every project.
 */
export function evaluateCommitTrust(
    info: Pick<
        ConfigRepoCommitInfo,
        'signatureStatus' | 'signerFingerprint' | 'authorEmail'
    >,
    policy: ConfigRepoTrustPolicy
): ConfigCommitTrust {
    const fingerprint = stripSignaturePrefix(info.signerFingerprint)
    const signer =
        info.signatureStatus === 'G' && fingerprint !== ''
            ? policy.trustedSigners
                  .map(stripSignaturePrefix)
                  .find(
                      (trusted) =>
                          trusted === fingerprint ||
                          fingerprint.endsWith(trusted) ||
                          trusted.endsWith(fingerprint)
                  )
            : undefined
    if (signer !== undefined) {
        return {
            status: 'trusted',
            via: 'signature',
            signerFingerprint: info.signerFingerprint,
        }
    }

    const author = normalize(info.authorEmail)
    if (
        author !== '' &&
        policy.trustedAuthors.map(normalize).includes(author)
    ) {
        return {
            status: 'trusted',
            via: 'author',
            signerFingerprint: info.signerFingerprint || null,
        }
    }

    if (policy.allowUntrusted) {
        return {
            status: 'trusted',
            via: 'open',
            signerFingerprint: info.signerFingerprint || null,
        }
    }

    return {
        status: 'untrusted',
        via: null,
        signerFingerprint: info.signerFingerprint || null,
    }
}

/**
 * Why a refusal happened, in words an operator can act on. Shared by plan,
 * apply and sync so the message never drifts from the rule.
 */
export function describeTrustRefusal(
    info: ConfigRepoCommitInfo,
    policy: ConfigRepoTrustPolicy
): string {
    const signed =
        info.signatureStatus === 'G'
            ? 'it is signed by a key that is not trusted'
            : info.signatureStatus === 'N'
              ? 'it is unsigned'
              : 'its signature did not verify'
    const trusted =
        policy.trustedSigners.length + policy.trustedAuthors.length > 0
            ? 'add the signer key or author email to the trusted list'
            : 'no signer/author is trusted (CONFIG_REPO_TRUSTED_SIGNERS / CONFIG_REPO_TRUSTED_AUTHORS)'
    return `Commit ${info.sha.slice(0, 12)} is refused: ${signed}, and ${trusted}.`
}
