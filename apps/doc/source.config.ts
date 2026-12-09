import { defineConfig } from 'fumadocs-mdx/config'

/**
 * Global MDX options only.
 *
 * Collections are defined in app code with the Macro API — see
 * `src/lib/source.ts` for the `content/docs` collection. Generated pages
 * (`content/docs/reference/api.mdx` and its JSON manifest, written by
 * `bun --cwd packages/sdk run docs:api`) remain ordinary MDX pages to this
 * loader: nothing here special-cases them, and `docs:api:check` is what keeps
 * them in sync with the contract.
 */
export default defineConfig({})
