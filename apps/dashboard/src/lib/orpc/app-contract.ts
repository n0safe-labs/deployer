import { bffContract } from '@deployer/bff-contracts'

/**
 * The dashboard's whole API: the screen-shaped procedures `bff` serves.
 *
 * No service namespace, no old BFF route. A screen that needs data asks for the
 * screen; it never learns which service owns which row.
 */
export const appContract = bffContract

export type AppContract = typeof appContract
