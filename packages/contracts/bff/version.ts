/**
 * The contract surface's own version.
 *
 * ── WHY A CONSTANT, NOT A PACKAGE VERSION ──────────────────────────────────
 * `package.json`'s version moves with every workspace publish and says nothing
 * about wire compatibility. This one is bumped by hand whenever a procedure is
 * removed or its input/output changes incompatibly, and the CLI imports the SAME
 * constant — so a client can compare majors without a second source of truth.
 */
export const BFF_CONTRACT_VERSION = '1.0.0'

/** The major a client must match to call this surface. */
export const BFF_CONTRACT_MAJOR = Number.parseInt(
    BFF_CONTRACT_VERSION.split('.')[0] ?? '1',
    10
)
