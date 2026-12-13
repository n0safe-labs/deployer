'use client'

import { useAccessCapabilities } from '../hooks'

/**
 * One capability of the signed-in viewer, from the global platform access overview.
 *
 * These are platform-role capabilities, not project roles: an owner of a project whose
 * platform role is `user` does not hold `deployment:break-glass` here, and a platform
 * operator does. Using this as the sole gate for a project-scoped action would hide it
 * from the project owners who may take it, so project actions read the caller's project
 * role from the server (`releaseAuthority`) and use this only as an extra allowance where
 * the platform grants one (break glass).
 *
 * While the overview has not answered, `can` says true: the control stays usable and the
 * server, which is the authority, refuses what the caller may not do.
 */
export function useCan(capability: string): boolean {
    return useAccessCapabilities().can(capability)
}
