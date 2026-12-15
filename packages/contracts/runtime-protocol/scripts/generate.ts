import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateArtifacts } from '../src/artifacts'

const rootDir = fileURLToPath(new URL('../../../../', import.meta.url))
const { files } = await generateArtifacts()
const written: string[] = []
for (const [relativePath, content] of [...files.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
)) {
    const target = join(rootDir, relativePath)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
    written.push(relativePath)
}
process.stdout.write(
    `Generated ${String(written.length)} protocol artifact(s): ${written.join(', ')}\n`
)
