import { spawn } from 'node:child_process'

import { Effect } from 'effect'

/**
 * Open a URL in the operator's browser, best effort.
 *
 * `start` uses this on a fresh node: the first run has nothing to show but the
 * configurator, and making the operator copy a URL out of the terminal is a
 * failure mode with no upside. A headless host simply gets the printed URL.
 */
export function openUrl(url: string): Effect.Effect<boolean> {
    return Effect.sync(() => {
        const [command, args] =
            process.platform === 'darwin'
                ? (['open', [url]] as const)
                : process.platform === 'win32'
                  ? (['cmd', ['/c', 'start', '', url]] as const)
                  : (['xdg-open', [url]] as const)

        try {
            const child = spawn(command, [...args], {
                detached: true,
                stdio: 'ignore',
            })
            child.unref()
            return true
        } catch {
            return false
        }
    })
}
