/**
 * The claim's names, shared by the edge guard (server) and the browser client.
 * No imports on purpose: this file is bundled into both.
 */

/** The header CLI/CI callers, and this app's own client, use instead of the cookie. */
export const SETUP_CLAIM_HEADER = 'x-setup-claim'

/** The HttpOnly cookie the claim URL is exchanged for. */
export const SETUP_CLAIM_COOKIE = 'deployer_setup_claim'
