import { type InferPageType, loader } from 'fumadocs-core/source'
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons'
import { defineDocs } from 'fumadocs-mdx/macro'

// `async: false` keeps the pre-v16 eager behaviour: the static export renders
// every page at build time from `page.data.body`/`page.data.toc` synchronously.
// The default (async) collection would require `await page.data.load()` in the
// page and OG routes instead.
export const docs = defineDocs({
    dir: 'content/docs',
    docs: {
        async: false,
    },
})

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader({
    baseUrl: '/docs',
    source: docs.toFumadocsSource(),
    plugins: [lucideIconsPlugin()],
})

export function getPageImage(page: InferPageType<typeof source>) {
    const segments = [...page.slugs, 'image.png']

    return {
        segments,
        url: `/og/docs/${segments.join('/')}`,
    }
}

export async function getLLMText(page: InferPageType<typeof source>) {
    const processed = await page.data.getText('processed')

    return `# ${page.data.title}

${processed}`
}
