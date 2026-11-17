/**
 * The header a peer presents a claim in (`AUTH-057`, `ARCH-054`).
 *
 * Its own module, with no imports: the shared service client and the BFF's header builder need the NAME without loading
 * the claim protocol (and the validator it carries) into every service that merely builds a request.
 */
export const CLAIM_HEADER = 'x-actor-claim'
