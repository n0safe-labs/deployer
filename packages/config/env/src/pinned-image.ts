/**
 * Image pins (NET-045).
 *
 * A platform image is either digest-pinned (`repo@sha256:<64 hex>`) or tag-pinned (`repo:<version>`, a tag that starts
 * with a digit). Anything else — `latest`, `dev`, `alpine`, `local`, or no tag at all — is a MOVABLE label: a rebuild
 * of it changes what the platform runs without any deployment, which is why a release must not contain one.
 *
 * The pin is enforced where the image is CHOSEN, not where it is run:
 *
 *   - the API's environment refuses a floating reference in production (that is the agent image, and the door image it
 *     publishes in `node.doors`);
 *   - the node agent refuses a `node.doors` setting whose image or digest is not the one the deployment pinned.
 *
 * Development may run a floating tag (`:dev` is what a local build produces) with
 * `NODE_AGENT_ALLOW_FLOATING_IMAGES=true`. That switch is refused in production by construction, so an environment
 * variable cannot weaken a release.
 */

/** The one door image the platform pins when nothing names another. Kept in step with `@deployer/node-agent-container`. */
export const PINNED_DOOR_IMAGE = 'nginx:1.27-alpine'

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/i
/** A version tag: `1.27-alpine`, `v3.6.10`, `2025.10.0`, `7-alpine`. A bare word (`alpine`, `dev`, `latest`) is not. */
const VERSION_TAG_PATTERN = /^v?[0-9]+(\.[0-9]+)*([._-][0-9A-Za-z]+)*$/
/**
 * Tags that name a moving target by convention. `local` is deliberately NOT here: it names the image a release built on
 * this host, which is what the provided production profile runs.
 */
const FLOATING_TAGS = new Set(['latest', 'dev'])

export type ImageReference = {
    /** Everything before the tag and the digest: `nginx`, `ghcr.io/org/app`. */
    readonly repository: string
    readonly tag: string | null
    readonly digest: string | null
}

/**
 * Split an image reference. Null when it is not one: an empty string, a tag with no repository, or a malformed
 * `sha256:` digest. A reference a registry would accept is not the same thing as a reference this platform can pin, so
 * the digest is validated here rather than at the docker call.
 */
export function parseImageReference(reference: string): ImageReference | null {
    const value = reference.trim()
    if (value === '') return null

    const at = value.indexOf('@')
    const name = at === -1 ? value : value.slice(0, at)
    const digest = at === -1 ? null : value.slice(at + 1)
    if (digest !== null && !DIGEST_PATTERN.test(digest)) return null

    // The tag is the last colon AFTER the last slash: a registry port (`registry:5000/app`) is not a tag.
    const lastSlash = name.lastIndexOf('/')
    const lastColon = name.lastIndexOf(':')
    const tagged = lastColon > lastSlash
    const repository = tagged ? name.slice(0, lastColon) : name
    const tag = tagged ? name.slice(lastColon + 1) : null

    if (repository === '' || tag === '') return null
    return { repository, tag, digest }
}

/**
 * Whether a reference names an exact build.
 *
 * `requireVersion` is the door's rule (a version tag or a digest). The agent's own image is the platform's build, so
 * its build tag (`local`, a release id) is enough — only `latest`, `dev` and an absent tag are floating.
 */
export function isPinnedImage(
    reference: string,
    options: { readonly requireVersion?: boolean } = {}
): boolean {
    const parsed = parseImageReference(reference)
    if (parsed === null) return false
    if (parsed.digest !== null) return true
    if (parsed.tag === null) return false
    const tag = parsed.tag.toLowerCase()
    if (FLOATING_TAGS.has(tag)) return false
    if (tag.startsWith('dev-') || tag.startsWith('dev.')) return false
    return options.requireVersion === false
        ? true
        : VERSION_TAG_PATTERN.test(parsed.tag)
}

export type ImagePinProblem = {
    /** `refuse` stops the boot; `warn` says it once and runs (development only). */
    readonly level: 'warn' | 'refuse'
    readonly reason: string
}

/**
 * Why a reference may not run here, or null when it may.
 *
 * - a malformed reference is refused everywhere: it is not an image;
 * - a digest or a version tag is pinned everywhere;
 * - in production a floating tag is refused, and `allowFloating` does not rescue it: the switch is development-only and
 *   is itself the reason for the refusal, so an operator sees why the release did not start;
 * - outside production a floating tag warns, and the switch silences the warning.
 */
export function imagePinProblem(
    reference: string,
    options: {
        readonly allowFloating: boolean
        readonly production: boolean
        /** Defaults to true: a version tag or a digest. `false` accepts a non-floating build tag (`local`). */
        readonly requireVersion?: boolean
    }
): ImagePinProblem | null {
    if (parseImageReference(reference) === null) {
        return {
            level: 'refuse',
            reason: `"${reference}" is not a valid image reference`,
        }
    }
    if (isPinnedImage(reference, { requireVersion: options.requireVersion })) {
        return null
    }

    if (options.production) {
        return {
            level: 'refuse',
            reason: options.allowFloating
                ? `"${reference}" is a floating tag and NODE_AGENT_ALLOW_FLOATING_IMAGES is a development-only override; a production deployment must name a version tag or a digest`
                : `"${reference}" is a floating tag; pin a version tag (for example ${PINNED_DOOR_IMAGE}) or a digest`,
        }
    }
    if (options.allowFloating) return null
    return {
        level: 'warn',
        reason: `"${reference}" is a floating tag; development may run it, a release must pin a version tag or a digest`,
    }
}

/**
 * Why a `node.doors` setting may not name this image, or null when it names the pinned one.
 *
 * The digest is compared as a digest, not as text: a setting that appends another digest to the same repository is
 * refused, and one that drops the digest the deployment pinned is refused too. A setting with no digest for a
 * tag-pinned image is the normal case.
 */
export function doorImageMismatch(
    pinned: string,
    provided: string
): string | null {
    if (pinned === provided) return null

    const want = parseImageReference(pinned)
    const got = parseImageReference(provided)
    const different = `image ${provided} is not the configured door image (${pinned})`
    if (want === null || got === null) return different
    if (want.repository !== got.repository) return different

    // A digest pin is decided by the digest alone: the tag beside it is documentation.
    if (want.digest !== null) {
        return got.digest === want.digest
            ? null
            : `image ${provided} does not match the pinned digest (${want.digest})`
    }
    if (got.digest !== null) {
        return `image ${provided} names a digest the deployment did not pin`
    }
    return got.tag === want.tag ? null : different
}

export type PlatformImageEnv = {
    readonly NODE_ENV?: string | undefined
    readonly NODE_AGENT_IMAGE?: string | undefined
    readonly DEPLOYER_DOOR_IMAGE?: string | undefined
    readonly NODE_AGENT_ALLOW_FLOATING_IMAGES?: boolean | undefined
}

/**
 * Every reason the platform's images may not start in this environment. Empty outside production and for a pinned
 * image; the API's boot parse turns a non-empty list into a failure naming the variable to set.
 */
export function productionImageProblems(
    env: PlatformImageEnv
): readonly string[] {
    if (env.NODE_ENV !== 'production') return []

    const allowFloating = env.NODE_AGENT_ALLOW_FLOATING_IMAGES === true
    const problems: string[] = []
    // The agent image is the platform's own build: a build tag (`local`) is enough, only `latest`/`dev`/no tag is not.
    // The door image is third-party, so production wants a version tag or a digest.
    const checked: (readonly [string, string | undefined, boolean])[] = [
        ['NODE_AGENT_IMAGE', env.NODE_AGENT_IMAGE, false],
        ['DEPLOYER_DOOR_IMAGE', env.DEPLOYER_DOOR_IMAGE, true],
    ]
    for (const [name, reference, requireVersion] of checked) {
        if (reference === undefined || reference === '') {
            problems.push(
                `${name} is unset in production: the deployment must name a pinned image`
            )
            continue
        }
        const problem = imagePinProblem(reference, {
            allowFloating,
            production: true,
            requireVersion,
        })
        if (problem !== null) {
            problems.push(`${name}=${reference}: ${problem.reason}`)
        }
    }
    return problems
}
