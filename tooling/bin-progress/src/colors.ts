/**
 * ANSI colors for CLI output.
 *
 * Dependency-free (no chalk/kleur): every consumer of this package runs its CLI
 * from source or from a bundle that must stay ASCII-only (see `line.ts`).
 */
export const c = {
    dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
    green: (s: string) => `\x1b[32m${s}\x1b[0m`,
    yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
    red: (s: string) => `\x1b[31m${s}\x1b[0m`,
    cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
}
