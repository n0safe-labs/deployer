/**
 * C6 — `Effect.tryPromise({ ... })` must receive an `AbortSignal`.
 *
 * A promise that cannot be interrupted outlives the fiber that started it: the request
 * times out, the fiber is interrupted, and the Docker/DB/HTTP call keeps running. The
 * package already ships the fix — `fromAbortable` (`@n0safe-labs/effect-core`) — which
 * threads the fiber's signal into the callback. The block therefore has to mention
 * `signal`, `AbortSignal` or `fromAbortable`.
 *
 * Only the object form is checked: that is the shape the architecture prescribes.
 *
 * Usage: bun scripts/check-abort-signal.ts
 */
import { readFileSync, readdirSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "..")
const SCAN = [resolve(ROOT, "apps"), resolve(ROOT, "packages"), resolve(ROOT, "tooling")]
const SKIP = new Set(["node_modules", "dist", ".turbo", ".next", "__tests__"])
const CALL = /Effect\.tryPromise\s*\(\s*\{/g
const HAS_SIGNAL = /\b(signal|AbortSignal|fromAbortable)\b/

function walk(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIP.has(entry.name)) continue
		const path = join(dir, entry.name)
		if (entry.isDirectory()) walk(path, out)
		else if (
			entry.name.endsWith(".ts") &&
			!entry.name.endsWith(".d.ts") &&
			!entry.name.endsWith(".spec.ts") &&
			!entry.name.endsWith(".e2e-spec.ts")
		)
			out.push(path)
	}
	return out
}

function lineOf(source: string, index: number): number {
	let line = 1
	for (let i = 0; i < index; i += 1) if (source[i] === "\n") line += 1
	return line
}

/**
 * The object literal that follows the call's `(`, braces included. String, template and
 * comment bodies are skipped so a `}` inside them cannot end the literal early.
 */
function blockAt(source: string, open: number): string {
	let depth = 0
	for (let i = open; i < source.length; i += 1) {
		const char = source[i]
		if (char === '"' || char === "'" || char === "`") {
			const quote = char
			for (i += 1; i < source.length && source[i] !== quote; i += 1) {
				if (source[i] === "\\") i += 1
			}
			continue
		}
		if (char === "/" && source[i + 1] === "/") {
			while (i < source.length && source[i] !== "\n") i += 1
			continue
		}
		if (char === "/" && source[i + 1] === "*") {
			for (i += 2; i < source.length && !(source[i] === "*" && source[i + 1] === "/"); i += 1);
			i += 1
			continue
		}
		if (char === "{") depth += 1
		else if (char === "}") {
			depth -= 1
			if (depth === 0) return source.slice(open, i + 1)
		}
	}
	return source.slice(open)
}

const violations: Array<{ file: string; line: number }> = []

for (const file of SCAN.flatMap((dir) => walk(dir))) {
	const rel = relative(ROOT, file)
	const source = readFileSync(file, "utf8")
	for (const match of source.matchAll(CALL)) {
		const block = blockAt(source, match.index + match[0].length - 1)
		if (!HAS_SIGNAL.test(block)) violations.push({ file: rel, line: lineOf(source, match.index) })
	}
}

if (violations.length > 0) {
	console.error(`FAIL: ${violations.length} Effect.tryPromise block(s) carry no AbortSignal:`)
	for (const v of violations) console.error(`  ${v.file}:${v.line}`)
	console.error(
		"\nUse fromAbortable(() => promise, error) from @n0safe-labs/effect-core, or pass the fiber's signal."
	)
	process.exit(1)
}

console.log("OK: every Effect.tryPromise block receives an AbortSignal.")
