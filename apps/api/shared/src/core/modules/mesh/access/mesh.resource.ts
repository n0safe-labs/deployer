import { defineResource } from '@deployer/nest-effect'

/**
 * The mesh as the shared control plane asks about it: its metrics, event streams and node configuration.
 *
 * Platform-wide: the mesh is the platform, not a project. `ping` is deliberately public and declares that instead.
 */
export const Mesh = defineResource('mesh', { scope: 'platform' })
