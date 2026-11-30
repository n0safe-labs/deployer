import { createHighlighter } from '@tanstack/highlight/core'
import { diff } from '@tanstack/highlight/languages/diff'
import { dockerfile } from '@tanstack/highlight/languages/dockerfile'
import { http } from '@tanstack/highlight/languages/http'
import { ini } from '@tanstack/highlight/languages/ini'
import { js } from '@tanstack/highlight/languages/js'
import { json } from '@tanstack/highlight/languages/json'
import { nginx } from '@tanstack/highlight/languages/nginx'
import { plaintext } from '@tanstack/highlight/languages/plaintext'
import { shell } from '@tanstack/highlight/languages/shell'
import { sql } from '@tanstack/highlight/languages/sql'
import { ts } from '@tanstack/highlight/languages/ts'
import { tsx } from '@tanstack/highlight/languages/tsx'
import { yaml } from '@tanstack/highlight/languages/yaml'

/**
 * The languages the dashboard actually prints: shell for install commands, yaml/json for
 * manifests and config, plus the handful of formats that show up in logs and payloads.
 * Kept small on purpose — TanStack Highlight ships every language, which is not a bundle
 * the console should pay for.
 */
export const highlighter = createHighlighter({
    languages: [
        plaintext,
        shell,
        yaml,
        json,
        ini,
        dockerfile,
        nginx,
        http,
        sql,
        diff,
        js,
        ts,
        tsx,
    ],
})
