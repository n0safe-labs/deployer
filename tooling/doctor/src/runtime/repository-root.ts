import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/** Find the Deployer workspace root without assuming the caller's cwd. */
export function repositoryRoot(start = process.cwd()): string {
    let current = resolve(start)

    for (;;) {
        if (
            existsSync(resolve(current, 'bun.lock')) &&
            existsSync(resolve(current, 'tooling/doctor/package.json'))
        ) {
            return current
        }

        const parent = dirname(current)
        if (parent === current) {
            throw new Error(
                'Could not find the Deployer workspace root. Pass --root <path>.'
            )
        }
        current = parent
    }
}
