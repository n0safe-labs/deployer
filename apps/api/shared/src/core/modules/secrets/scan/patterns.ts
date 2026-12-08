/**
 * Provider credential shapes the secret scanner recognises.
 *
 * ── WHY PREFIXES, NOT "LOOKS RANDOM" ──────────────────────────────────────
 * A generic "long random string" rule flags hashes, build ids, base64 images and
 * minified source. Every HIGH-confidence entry here names a PROVIDER whose
 * credential has a fixed, documented prefix, so a finding is actionable: it says
 * which secret leaked and where to revoke it. The one contextual pattern (an
 * assignment to a secret-looking key) is deliberately LOW confidence and is
 * skipped for placeholders, templates and short values.
 *
 * A pattern may name the capture group that holds the secret. The scanner uses
 * `d` (indices) so the finding spans exactly that group and redaction keeps the
 * surrounding `KEY=` text intact — a redacted `.env` line still parses.
 */

export type SecretConfidence = 'high' | 'medium' | 'low'

/** Stable machine names, safe to persist and render. */
export type SecretProvider =
    | 'aws-access-key-id'
    | 'aws-secret-access-key'
    | 'github-token'
    | 'github-fine-grained-token'
    | 'gitlab-token'
    | 'slack-token'
    | 'stripe-secret-key'
    | 'google-api-key'
    | 'private-key'
    | 'jwt'
    | 'generic-secret-assignment'

export interface SecretPattern {
    readonly provider: SecretProvider
    /** Human label for a banner or an audit detail. */
    readonly label: string
    readonly confidence: SecretConfidence
    readonly pattern: RegExp
    /** 1-based capture group holding the credential; absent = the whole match. */
    readonly secretGroup?: number
}

/** A value that is obviously a placeholder is not a leak. */
export const PLACEHOLDER_MARKERS: readonly RegExp[] = [
    /\$\{/u,
    /\{\{/u,
    /\byour[-_ ]?/iu,
    /\bexample\b/iu,
    /\bplaceholder\b/iu,
    /\bchangeme\b/iu,
    /\breplace[-_ ]?me\b/iu,
    /\bdummy\b/iu,
    /\bsample\b/iu,
    /\b(fake|test)[-_ ]?(key|token|secret)\b/iu,
    /(?:x{8,}|\*{3,}|•{3,})/u,
    /\bnot[-_]?a[-_]?real\b/iu,
]

/** The value of a contextual assignment is only interesting when it is not a bare word. */
const GENERIC_VALUE = '[A-Za-z0-9_\\-+/=]{16,256}'
const GENERIC_KEY =
    '(?:api[_-]?key|secret|token|password|passwd|client[_-]?secret|private[_-]?key|access[_-]?key|credential)'

export const SECRET_PATTERNS: readonly SecretPattern[] = [
    {
        provider: 'private-key',
        label: 'a PEM private key',
        confidence: 'high',
        pattern:
            /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/gu,
    },
    {
        provider: 'aws-access-key-id',
        label: 'an AWS access-key id',
        confidence: 'high',
        pattern: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/gu,
    },
    {
        provider: 'aws-secret-access-key',
        label: 'an AWS secret access key',
        confidence: 'high',
        // Contextual: the 40-character secret is only recognisable next to its name.
        pattern: new RegExp(
            `aws[_-]?secret[_-]?access[_-]?key\\s*[=:]\\s*["']?([A-Za-z0-9/+=]{40})\\b`,
            'giu'
        ),
        secretGroup: 1,
    },
    {
        provider: 'github-token',
        label: 'a GitHub token',
        confidence: 'high',
        pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/gu,
    },
    {
        provider: 'github-fine-grained-token',
        label: 'a GitHub fine-grained token',
        confidence: 'high',
        pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/gu,
    },
    {
        provider: 'gitlab-token',
        label: 'a GitLab token',
        confidence: 'high',
        pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/gu,
    },
    {
        provider: 'slack-token',
        label: 'a Slack token',
        confidence: 'high',
        pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/gu,
    },
    {
        provider: 'stripe-secret-key',
        label: 'a Stripe secret key',
        confidence: 'high',
        pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}\b/gu,
    },
    {
        provider: 'google-api-key',
        label: 'a Google API key',
        confidence: 'high',
        pattern: /\bAIza[0-9A-Za-z_-]{35}\b/gu,
    },
    {
        provider: 'jwt',
        label: 'a signed JSON Web Token',
        confidence: 'medium',
        pattern:
            /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gu,
    },
    {
        provider: 'generic-secret-assignment',
        label: 'a secret-looking assignment',
        confidence: 'low',
        pattern: new RegExp(
            `\\b${GENERIC_KEY}\\b\\s*[=:]\\s*["']?(${GENERIC_VALUE})\\b`,
            'giu'
        ),
        secretGroup: 1,
    },
]
