import {
    defineConfig,
    defineDocs,
    frontmatterSchema,
    metaSchema,
} from 'fumadocs-mdx/config'

/**
 * Generated pages
 *
 * `content/docs/reference/api.mdx` and its JSON manifest are written by
 * `bun --cwd packages/sdk run docs:api`, which walks `bffContract` and reads
 * each procedure's OpenAPI metadata. They are ordinary MDX pages to this
 * loader: nothing here should special-case them, and `docs:api:check` is what
 * keeps them in sync with the contract.
 *
 * You can customise Zod schemas for frontmatter and `meta.json` here
 * see https://fumadocs.dev/docs/mdx/collections
 */
export const docs = defineDocs({
    dir: 'content/docs',
    docs: {
        schema: frontmatterSchema,
        postprocess: {
            includeProcessedMarkdown: true,
        },
    },
    meta: {
        schema: metaSchema,
    },
})

export default defineConfig({
    mdxOptions: {
        // MDX options
    },
})
