import type { Config } from 'prettier'

/**
 * The org preset is four options. Inlining it keeps `bun fmt` from loading a
 * package through a subprocess on every workspace, which was flaky on a cold
 * standalone checkout and made `format:check` fail before it formatted a file.
 */
const config: Config = {
    trailingComma: 'es5',
    tabWidth: 4,
    semi: false,
    singleQuote: true,
}

export default config
