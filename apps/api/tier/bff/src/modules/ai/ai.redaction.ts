/**
 * Server-side redaction for everything that can leave the platform or be stored.
 *
 * ── WHY THIS RUNS BEFORE THE PROVIDER AND BEFORE THE INSERT ────────────────
 * Logs, incident timelines and error strings are written by many processes and
 * can carry an environment value, a token, a connection string or a private
 * key. A prompt is a copy of that text sent to a third party; the ledger is a
 * second copy kept indefinitely. Redacting in one place, before both, is the
 * only arrangement where a future caller cannot accidentally skip it.
 *
 * ── WHY THE MARKERS ARE `<redacted:kind>` ──────────────────────────────────
 * The marker keeps the shape of the sentence readable ("password=<redacted:…>")
 * while being impossible to match again: every value charset below excludes
 * `<` and `>`. Redaction is therefore idempotent, and the count of a second pass
 * is zero — which is what lets the service record a truthful count instead of
 * inflating it.
 *
 * ── WHY THE LIST IS DELIBERATELY BROAD ────────────────────────────────────
 * A false positive costs a token of context; a false negative sends a
 * credential to a model provider and stores it. The patterns cover the shapes
 * the platform itself writes (provider keys, GitHub tokens, Slack tokens, AWS
 * keys, bearer headers, `password=`/`token=` assignments, PEM blocks,
 * credential-bearing URLs and long base64 blobs).
 */

/** A redaction marker that cannot match any rule again. */
const marker = (kind: string) => `<redacted:${kind}>`

type Rule = {
    readonly kind: string
    readonly pattern: RegExp
    readonly replace: (match: string, ...groups: string[]) => string
}

/**
 * The rule order matters only for readability: URL credentials are removed
 * before the assignment rule could see the password as a bare value, and PEM
 * blocks are removed before the base64 rule can gnaw at their body.
 */
const RULES: readonly Rule[] = [
    {
        kind: 'pem-private-key',
        pattern:
            /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
        replace: () => marker('pem-private-key'),
    },
    {
        kind: 'provider-key',
        pattern:
            /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
        replace: () => marker('provider-key'),
    },
    {
        kind: 'url-credentials',
        pattern: /(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s:@<>]+):([^/\s@<>]+)@/gi,
        replace: (_match, scheme) =>
            `${scheme ?? ''}${marker('url-credentials')}@`,
    },
    {
        kind: 'bearer-token',
        pattern: /(\bBearer\s+)([A-Za-z0-9._~+/=-]{12,})/gi,
        replace: (_match, prefix) => `${prefix ?? ''}${marker('bearer-token')}`,
    },
    {
        kind: 'credential',
        pattern:
            /((?:password|passwd|client_secret|secret|access_token|refresh_token|token|api_key|apikey|access_key|aws_secret_access_key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&"'<>]{4,})/gi,
        replace: (_match, prefix) => `${prefix ?? ''}${marker('credential')}`,
    },
    {
        kind: 'blob',
        // 80+ base64-ish characters: encoded keys and payloads, not prose.
        pattern: /[A-Za-z0-9+/]{80,}={0,2}/g,
        replace: () => marker('blob'),
    },
]

export type AiRedactionResult = {
    readonly text: string
    /** How many spans were replaced; zero means the text carried nothing matched. */
    readonly count: number
}

/**
 * Redact secret-shaped spans.
 *
 * Pure and idempotent: `redactAiText(redactAiText(text).text).count` is always
 * zero, because no marker can match a rule.
 */
export function redactAiText(text: string): AiRedactionResult {
    let redacted = text
    let count = 0
    for (const rule of RULES) {
        let hits = 0
        redacted = redacted.replace(
            rule.pattern,
            // The replacement keeps the capture groups the rule declares.
            (...args: unknown[]) => {
                hits += 1
                const groups = args.filter(
                    (value): value is string => typeof value === 'string'
                )
                return rule.replace(groups[0] ?? '', ...groups.slice(1))
            }
        )
        count += hits
    }
    return { text: redacted, count }
}

/** The hard line bound for an operator-supplied excerpt, applied again server-side. */
export const AI_LOG_EXCERPT_MAX_LINES = 200

export type AiBoundedExcerpt = {
    readonly text: string
    /** True when older lines were dropped; the newest lines are the ones kept. */
    readonly truncated: boolean
}

/**
 * Keep the newest `maxLines` lines of an excerpt.
 *
 * A failure is at the END of a log, so the newest window is the useful one.
 * Line endings are normalized once; an excerpt that already fits is returned
 * unchanged (apart from the ending), which keeps `truncated` truthful.
 */
export function boundAiLogExcerpt(
    text: string,
    maxLines: number = AI_LOG_EXCERPT_MAX_LINES
): AiBoundedExcerpt {
    const lines = text.replace(/\r\n/g, '\n').split('\n')
    if (lines.length <= maxLines)
        return { text: lines.join('\n'), truncated: false }
    return {
        text: lines.slice(lines.length - maxLines).join('\n'),
        truncated: true,
    }
}
