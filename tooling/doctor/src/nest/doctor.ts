import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import * as ts from 'typescript-api'

export type Severity = 'error' | 'warning' | 'info'
export interface Finding {
    id: string
    rule: string
    severity: Severity
    title: string
    message: string
    file?: string
    line?: number
    project?: string
    confidence: 'confirmed' | 'high' | 'inferred' | 'unverified'
    evidence?: string[]
    suggestions: string[]
}
export interface Dependency {
    token: string
    index: number
    optional: boolean
    explicit: boolean
    typeOnly: boolean
    erased: boolean
    line: number
}
export interface Provider {
    tokens: string[]
    implementation?: string
    dependencies: string[]
    line: number
    effectRequires: string[]
    effectLayer: boolean
}
export interface ControllerRoute {
    controller: string
    method: string
    verb: string
    path: string
    file: string
    line: number
}
export interface DependencyEdge {
    consumer: string
    token: string
    kind: 'provider' | 'controller' | 'factory' | 'effect-layer'
    file: string
    line: number
    index: number
}
export interface ModuleNode {
    name: string
    file: string
    project: string
    line: number
    global: boolean
    imports: string[]
    importFiles: string[]
    providers: Provider[]
    controllers: string[]
    routes: ControllerRoute[]
    dependencyEdges: DependencyEdge[]
    exports: string[]
    opaque: string[]
}
export interface AnalysisResult {
    root: string
    scannedFiles: number
    modules: ModuleNode[]
    findings: Finding[]
    roots: { module: string; file: string }[]
}
interface ClassRecord {
    name: string
    file: string
    source: ts.SourceFile
    node: ts.ClassDeclaration | ts.ClassExpression
    kind: 'module' | 'controller' | 'injectable' | 'class'
    moduleMeta?: ts.ObjectLiteralExpression
    global: boolean
}
interface ModuleRecord extends ModuleNode {
    classRecord: ClassRecord
    importRecords: ModuleRecord[]
}
const SKIP = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.next',
    'coverage',
    'vendor',
    'generated',
    '__generated__',
])
const BUILT_INS = new Set([
    'String',
    'Number',
    'Boolean',
    'Object',
    'Function',
    'Array',
    'Promise',
    'Date',
    'Symbol',
    'BigInt',
])
const norm = (p: string): string => p.replace(/\\/g, '/')
const lineOf = (node: ts.Node): number =>
    node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue
        const path = resolve(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            entry.isFile() &&
            /\.(?:ts|tsx|mts|cts)$/.test(entry.name) &&
            !/\.d\.(?:ts|mts|cts)$/.test(entry.name) &&
            !/\.(?:spec|test|e2e-spec)\.(?:ts|tsx|mts|cts)$/.test(entry.name)
        )
            out.push(path)
    }
    return out
}
function projectOf(root: string, file: string): string {
    const rel = norm(relative(root, file))
    const parts = rel.split('/')
    if (parts[0] === 'apps' && parts[1] === 'api' && parts[2] === 'shared')
        return 'apps/api/shared'
    if (
        parts[0] === 'apps' &&
        parts[1] === 'api' &&
        parts[2] === 'tier' &&
        parts[3]
    )
        return parts.slice(0, 4).join('/')
    if (parts[0] === 'apps' && parts[1]) return parts.slice(0, 2).join('/')
    if (parts[0] === 'packages' && parts[1]) {
        const nested = parts.length >= 3 ? parts.slice(0, 3).join('/') : ''
        if (nested && existsSync(resolve(root, nested, 'package.json')))
            return nested
        return parts.slice(0, 2).join('/')
    }
    return parts[0] ?? '.'
}
function decoratorsOf(node: ts.Node): readonly ts.Decorator[] {
    return ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []
}
function decoratorCall(node: ts.Decorator): ts.CallExpression | undefined {
    return ts.isCallExpression(node.expression) ? node.expression : undefined
}
function decoratorName(node: ts.Decorator): string {
    const call = decoratorCall(node)
    const exp = call?.expression ?? node.expression
    return ts.isIdentifier(exp)
        ? exp.text
        : ts.isPropertyAccessExpression(exp)
          ? exp.name.text
          : ''
}
function prop(
    obj: ts.ObjectLiteralExpression | undefined,
    name: string
): ts.Expression | undefined {
    if (!obj) return undefined
    for (const item of obj.properties) {
        if (!ts.isPropertyAssignment(item)) continue
        const key =
            ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)
                ? item.name.text
                : ''
        if (key === name) return item.initializer
    }
    return undefined
}
function tokenName(
    node: ts.Expression | undefined,
    source: ts.SourceFile
): string | undefined {
    if (!node) return undefined
    if (ts.isParenthesizedExpression(node))
        return tokenName(node.expression, source)
    if (
        ts.isAsExpression(node) ||
        ts.isTypeAssertionExpression(node) ||
        ts.isNonNullExpression(node)
    )
        return tokenName(node.expression, source)
    if (ts.isIdentifier(node)) return node.text
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        return node.text
    if (ts.isPropertyAccessExpression(node)) return node.getText(source)
    if (ts.isElementAccessExpression(node)) return node.getText(source)
    if (ts.isCallExpression(node)) {
        const exp = node.expression
        if (ts.isIdentifier(exp) && exp.text === 'forwardRef') {
            const arg = node.arguments[0]
            if (
                arg !== undefined &&
                ts.isArrowFunction(arg) &&
                !ts.isBlock(arg.body)
            )
                return tokenName(arg.body, source)
        }
        if (ts.isPropertyAccessExpression(exp))
            return tokenName(exp.expression, source)
        return tokenName(exp, source)
    }
    if (ts.isArrowFunction(node) && !ts.isBlock(node.body))
        return tokenName(node.body, source)
    return node.getText(source).replace(/\s+/g, '')
}
function arrayItems(
    expr: ts.Expression | undefined,
    source: ts.SourceFile,
    variables: Map<string, ts.Expression>,
    seen = new Set<string>()
): ts.Expression[] {
    if (!expr) return []
    if (
        ts.isParenthesizedExpression(expr) ||
        ts.isAsExpression(expr) ||
        ts.isTypeAssertionExpression(expr)
    )
        return arrayItems(expr.expression, source, variables, seen)
    if (ts.isArrayLiteralExpression(expr)) {
        const values: ts.Expression[] = []
        for (const element of expr.elements) {
            if (ts.isSpreadElement(element))
                values.push(
                    ...arrayItems(element.expression, source, variables, seen)
                )
            else values.push(element)
        }
        return values
    }
    if (
        ts.isIdentifier(expr) &&
        variables.has(expr.text) &&
        !seen.has(expr.text)
    ) {
        const next = new Set(seen)
        next.add(expr.text)
        return arrayItems(variables.get(expr.text), source, variables, next)
    }
    return []
}
function variablesIn(source: ts.SourceFile): Map<string, ts.Expression> {
    const values = new Map<string, ts.Expression>()
    const visit = (node: ts.Node): void => {
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer
        )
            values.set(node.name.text, node.initializer)
        ts.forEachChild(node, visit)
    }
    visit(source)
    return values
}
function findMetadata(node: ts.ClassDeclaration): {
    meta?: ts.ObjectLiteralExpression
    global: boolean
} {
    let meta: ts.ObjectLiteralExpression | undefined
    let global = decoratorsOf(node).some((d) => decoratorName(d) === 'Global')
    for (const dec of decoratorsOf(node)) {
        if (decoratorName(dec) !== 'Module') continue
        const first = decoratorCall(dec)?.arguments[0]
        if (first && ts.isObjectLiteralExpression(first)) meta = first
    }
    for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue
        for (const type of clause.types) {
            const exp = type.expression
            if (!ts.isCallExpression(exp)) continue
            const name = ts.isIdentifier(exp.expression)
                ? exp.expression.text
                : ''
            if (
                name === 'createModuleContext' ||
                name === 'createGlobalModule'
            ) {
                const first = exp.arguments[0]
                if (first && ts.isObjectLiteralExpression(first)) meta = first
                if (name === 'createGlobalModule') global = true
            }
        }
    }
    return { meta, global }
}
function classKind(
    node: ts.ClassDeclaration | ts.ClassExpression,
    moduleMeta?: ts.ObjectLiteralExpression
): ClassRecord['kind'] {
    if (moduleMeta) return 'module'
    if (decoratorsOf(node).some((d) => decoratorName(d) === 'Controller'))
        return 'controller'
    if (decoratorsOf(node).some((d) => decoratorName(d) === 'Injectable'))
        return 'injectable'
    return 'class'
}
function className(node: ts.ClassDeclaration | ts.ClassExpression): string {
    return node.name?.text ?? '<anonymous>'
}
function classRecords(files: string[]): ClassRecord[] {
    const records: ClassRecord[] = []
    for (const file of files) {
        const source = ts.createSourceFile(
            file,
            readFileSync(file, 'utf8'),
            ts.ScriptTarget.Latest,
            true
        )
        const visit = (node: ts.Node): void => {
            if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
                const found = ts.isClassDeclaration(node)
                    ? findMetadata(node)
                    : { meta: undefined, global: false }
                records.push({
                    name: className(node),
                    file,
                    source,
                    node,
                    kind: classKind(node, found.meta),
                    moduleMeta: found.meta,
                    global: found.global,
                })
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    return records
}
function findImport(
    record: ClassRecord,
    local: string
): { spec: string; imported: string } | undefined {
    for (const stmt of record.source.statements) {
        if (
            !ts.isImportDeclaration(stmt) ||
            !ts.isStringLiteral(stmt.moduleSpecifier) ||
            !stmt.importClause
        )
            continue
        const clause = stmt.importClause
        if (clause.name?.text === local)
            return { spec: stmt.moduleSpecifier.text, imported: 'default' }
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            for (const element of clause.namedBindings.elements) {
                if (element.name.text === local)
                    return {
                        spec: stmt.moduleSpecifier.text,
                        imported:
                            element.propertyName?.text ?? element.name.text,
                    }
            }
        }
    }
    return undefined
}
function resolveImportFile(
    root: string,
    record: ClassRecord,
    spec: string
): string | undefined {
    const rel = norm(relative(root, record.file))
    const ownRoot = /^(apps\/api\/(?:shared|tier\/[^/]+)\/src)\//.exec(rel)?.[1]
    if (spec.startsWith('@/') && ownRoot) {
        const base = resolve(root, ownRoot, spec.slice(2))
        for (const suffix of ['', '.ts', '.tsx', '.mts', '.cts', '/index.ts'])
            if (existsSync(`${base}${suffix}`))
                return resolve(`${base}${suffix}`)
    }
    if (spec.startsWith('@deployer/shared/')) {
        const base = resolve(
            root,
            'apps/api/shared/src',
            spec.slice('@deployer/shared/'.length)
        )
        for (const suffix of ['', '.ts', '.tsx', '.mts', '.cts', '/index.ts'])
            if (existsSync(`${base}${suffix}`))
                return resolve(`${base}${suffix}`)
    }
    const options: ts.CompilerOptions = {
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        baseUrl: root,
        allowImportingTsExtensions: true,
        paths: { '@/*': ['apps/api/tier/*/src/*'] },
    }
    const result = ts.resolveModuleName(spec, record.file, options, ts.sys)
        .resolvedModule?.resolvedFileName
    if (result && existsSync(result)) return resolve(result)
    if (spec.startsWith('.')) {
        const base = resolve(dirname(record.file), spec)
        for (const suffix of ['', '.ts', '.tsx', '.mts', '.cts', '/index.ts'])
            if (existsSync(`${base}${suffix}`))
                return resolve(`${base}${suffix}`)
    }
    return undefined
}
function resolveClass(
    root: string,
    from: ClassRecord,
    name: string,
    all: ClassRecord[]
): ClassRecord | undefined {
    const local = all.find((x) => x.file === from.file && x.name === name)
    if (local) return local
    const imported = findImport(from, name)
    if (imported) {
        const file = resolveImportFile(root, from, imported.spec)
        const match = all.find(
            (x) => x.file === file && x.name === imported.imported
        )
        if (match) return match
    }
    const matches = all.filter((x) => x.name === name)
    return matches.length === 1 ? matches[0] : undefined
}
function resolveImplementation(
    root: string,
    from: ClassRecord,
    name: string,
    all: ClassRecord[]
): ClassRecord | undefined {
    if (!name.endsWith('.live')) return resolveClass(root, from, name, all)
    const tag = resolveClass(root, from, name.slice(0, -5), all)
    if (tag) {
        for (const member of tag.node.members) {
            if (
                !ts.isPropertyDeclaration(member) ||
                propertyName(member) !== 'live' ||
                !member.initializer
            )
                continue
            if (ts.isClassExpression(member.initializer)) {
                const match = all.find((x) => x.node === member.initializer)
                if (match) return match
            }
        }
    }
    return resolveClass(root, from, name.slice(0, -5), all)
}
function lineTokens(
    expr: ts.Expression | undefined,
    record: ClassRecord,
    vars: Map<string, ts.Expression>
): { name: string; line: number }[] {
    return arrayItems(expr, record.source, vars)
        .map((x) => ({
            name: tokenName(x, record.source) ?? '',
            line: lineOf(x),
        }))
        .filter((x) => x.name.length > 0)
}
function effectLayerInfo(
    expr: ts.Expression,
    record: ClassRecord,
    root: string,
    all: ClassRecord[]
): { provides: string[]; requires: string[] } | undefined {
    let target: ts.Expression | undefined = expr
    if (ts.isIdentifier(expr)) {
        const imported = findImport(record, expr.text)
        if (imported) {
            const file = resolveImportFile(root, record, imported.spec)
            if (file) {
                const other = all.find((x) => x.file === file)
                const otherSource =
                    other?.source ??
                    ts.createSourceFile(
                        file,
                        readFileSync(file, 'utf8'),
                        ts.ScriptTarget.Latest,
                        true
                    )
                const vars = variablesIn(otherSource)
                target = vars.get(imported.imported) ?? vars.get(expr.text)
                if (target) {
                    const obj = locateLayerObject(target, otherSource, vars)
                    if (obj) return layerArrays(obj, otherSource)
                }
            }
        }
        target = variablesIn(record.source).get(expr.text)
    }
    if (!target) return undefined
    const obj = locateLayerObject(
        target,
        record.source,
        variablesIn(record.source)
    )
    return obj ? layerArrays(obj, record.source) : undefined
}
function locateLayerObject(
    expr: ts.Expression,
    source: ts.SourceFile,
    vars: Map<string, ts.Expression>
): ts.ObjectLiteralExpression | undefined {
    if (ts.isIdentifier(expr)) {
        const init = vars.get(expr.text)
        if (init) return locateLayerObject(init, source, vars)
    }
    if (ts.isObjectLiteralExpression(expr)) {
        if (prop(expr, 'provides') || prop(expr, 'requires')) return expr
        for (const p of expr.properties) {
            if (ts.isPropertyAssignment(p)) {
                const nested = locateLayerObject(p.initializer, source, vars)
                if (nested) return nested
            }
        }
    }
    if (ts.isCallExpression(expr)) {
        for (const arg of expr.arguments) {
            const nested = locateLayerObject(arg, source, vars)
            if (nested) return nested
        }
    }
    if (
        ts.isAsExpression(expr) ||
        ts.isSatisfiesExpression(expr) ||
        ts.isParenthesizedExpression(expr)
    )
        return locateLayerObject(expr.expression, source, vars)
    return undefined
}
function layerArrays(
    obj: ts.ObjectLiteralExpression,
    source: ts.SourceFile
): { provides: string[]; requires: string[] } {
    const vars = variablesIn(source)
    return {
        provides: arrayItems(prop(obj, 'provides'), source, vars)
            .map((x) => tokenName(x, source) ?? '')
            .filter(Boolean),
        requires: arrayItems(prop(obj, 'requires'), source, vars)
            .map((x) => tokenName(x, source) ?? '')
            .filter(Boolean),
    }
}
function propertyName(p: ts.NamedDeclaration): string {
    if (!p.name) return ''
    return ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)
        ? p.name.text
        : ''
}
function providerFrom(
    expr: ts.Expression,
    record: ClassRecord,
    root: string,
    all: ClassRecord[],
    vars: Map<string, ts.Expression>
): Provider {
    if (ts.isIdentifier(expr)) {
        const layer = effectLayerInfo(expr, record, root, all)
        if (layer)
            return {
                tokens: layer.provides,
                implementation: expr.text,
                dependencies: [],
                effectRequires: layer.requires,
                effectLayer: true,
                line: lineOf(expr),
            }
        return {
            tokens: [expr.text],
            implementation: expr.text,
            dependencies: [],
            effectRequires: [],
            effectLayer: false,
            line: lineOf(expr),
        }
    }
    if (!ts.isObjectLiteralExpression(expr)) {
        const name = tokenName(expr, record.source) ?? '<dynamic>'
        const layer = effectLayerInfo(expr, record, root, all)
        return {
            tokens: layer?.provides ?? [name],
            implementation: name,
            dependencies: [],
            effectRequires: layer?.requires ?? [],
            effectLayer: !!layer,
            line: lineOf(expr),
        }
    }
    const provide = tokenName(prop(expr, 'provide'), record.source)
    const useClass = tokenName(prop(expr, 'useClass'), record.source)
    const useExisting = tokenName(prop(expr, 'useExisting'), record.source)
    const inject = lineTokens(prop(expr, 'inject'), record, vars).map(
        (x) => x.name
    )
    const useFactory = prop(expr, 'useFactory')
    return {
        tokens: [provide ?? useClass ?? useExisting ?? '<dynamic>'],
        implementation: useClass,
        dependencies: useFactory ? inject : [],
        effectRequires: [],
        effectLayer: false,
        line: lineOf(expr),
    }
}
function dependencyList(
    record: ClassRecord,
    typeNames: Set<string>
): Dependency[] {
    const ctor = record.node.members.find(ts.isConstructorDeclaration)
    if (!ctor) return []
    return ctor.parameters.map((param, index) => {
        const decs = decoratorsOf(param)
        const inject = decs.find((d) => decoratorName(d) === 'Inject')
        const explicit = !!inject
        const tokenExpr = inject
            ? decoratorCall(inject)?.arguments[0]
            : undefined
        const type = param.type
        const typeName =
            type && ts.isTypeReferenceNode(type)
                ? ts.isIdentifier(type.typeName)
                    ? type.typeName.text
                    : type.typeName.right.text
                : undefined
        const token =
            tokenName(tokenExpr, record.source) ?? typeName ?? 'Object'
        const imported = typeName ? findImport(record, typeName) : undefined
        const typeOnly =
            !!imported &&
            (() => {
                const statement = record.source.statements.find(
                    (s) =>
                        ts.isImportDeclaration(s) &&
                        ts.isStringLiteral(s.moduleSpecifier) &&
                        s.moduleSpecifier.text === imported.spec
                )
                if (
                    !statement ||
                    !ts.isImportDeclaration(statement) ||
                    !statement.importClause
                )
                    return false
                const clause = statement.importClause
                if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword)
                    return true
                return (
                    !!clause.namedBindings &&
                    ts.isNamedImports(clause.namedBindings) &&
                    clause.namedBindings.elements.some(
                        (e) => e.name.text === typeName && e.isTypeOnly
                    )
                )
            })()
        const erased =
            !explicit &&
            !!typeName &&
            (typeNames.has(typeName) || typeOnly || BUILT_INS.has(typeName))
        return {
            token,
            index,
            optional: decs.some((d) => decoratorName(d) === 'Optional'),
            explicit,
            typeOnly,
            erased,
            line: lineOf(param),
        }
    })
}
function controllerRouteRecords(record: ClassRecord): ControllerRoute[] {
    const basePath = decoratorsOf(record.node).find(
        (d) => decoratorName(d) === 'Controller'
    )
    const baseValue = basePath
        ? decoratorCall(basePath)?.arguments[0]
        : undefined
    const base =
        baseValue &&
        (ts.isStringLiteral(baseValue) ||
            ts.isNoSubstitutionTemplateLiteral(baseValue))
            ? baseValue.text
            : ''
    const verbs: Record<string, string> = {
        Get: 'GET',
        Post: 'POST',
        Put: 'PUT',
        Patch: 'PATCH',
        Delete: 'DELETE',
        Options: 'OPTIONS',
        Head: 'HEAD',
        All: 'ALL',
        Sse: 'SSE',
        MessagePattern: 'MESSAGE',
        EventPattern: 'EVENT',
    }
    const routes: ControllerRoute[] = []
    for (const member of record.node.members) {
        if (!ts.isMethodDeclaration(member)) continue
        const method = member.name.getText(record.source)
        for (const decorator of decoratorsOf(member)) {
            const verb = verbs[decoratorName(decorator)]
            if (!verb) continue
            const arg = decoratorCall(decorator)?.arguments[0]
            const tail =
                arg &&
                (ts.isStringLiteral(arg) ||
                    ts.isNoSubstitutionTemplateLiteral(arg))
                    ? arg.text
                    : ''
            const path = `/${[base, tail]
                .filter(Boolean)
                .map((part) => part.split('/').filter(Boolean).join('/'))
                .filter(Boolean)
                .join('/')}`
            routes.push({
                controller: record.name,
                method,
                verb,
                path: path === '/' ? '/' : path,
                file: record.file,
                line: lineOf(member),
            })
        }
    }
    return routes
}
function metadataFor(
    record: ClassRecord,
    root: string,
    all: ClassRecord[]
): ModuleRecord | undefined {
    const meta = record.moduleMeta
    if (!meta) return undefined
    const vars = variablesIn(record.source)
    const imports = lineTokens(prop(meta, 'imports'), record, vars)
    const providers = arrayItems(
        prop(meta, 'providers'),
        record.source,
        vars
    ).map((x) => providerFrom(x, record, root, all, vars))
    const controllers = lineTokens(prop(meta, 'controllers'), record, vars).map(
        (x) => x.name
    )
    const routes = controllers.flatMap((name) => {
        const controller = resolveClass(root, record, name, all)
        return controller
            ? controllerRouteRecords(controller).map((route) => ({
                  ...route,
                  file: norm(relative(root, controller.file)),
              }))
            : []
    })
    const exports = lineTokens(prop(meta, 'exports'), record, vars).map(
        (x) => x.name
    )
    const opaque = imports
        .filter((x) => !resolveClass(root, record, x.name, all))
        .map((x) => x.name)
    return {
        name: record.name,
        file: norm(relative(root, record.file)),
        project: projectOf(root, record.file),
        line: lineOf(record.node),
        global: record.global,
        imports: imports.map((x) => x.name),
        importFiles: imports.map((x) => {
            const resolved = resolveClass(root, record, x.name, all)
            return resolved ? norm(relative(root, resolved.file)) : ''
        }),
        providers,
        controllers,
        routes,
        dependencyEdges: [],
        exports,
        opaque,
        classRecord: record,
        importRecords: [],
    }
}
function rootsFrom(
    files: string[],
    root: string
): { module: string; file: string }[] {
    const result: { module: string; file: string }[] = []
    for (const file of files) {
        const source = ts.createSourceFile(
            file,
            readFileSync(file, 'utf8'),
            ts.ScriptTarget.Latest,
            true
        )
        const hasBootstrapApi = /bootstrapApiServer\s*\(/.test(source.text)
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node)) {
                const expression = node.expression
                const callName = ts.isIdentifier(expression)
                    ? expression.text
                    : ts.isPropertyAccessExpression(expression)
                      ? expression.name.text
                      : ''
                if (
                    ts.isPropertyAccessExpression(expression) &&
                    expression.name.text === 'create' &&
                    expression.expression.getText(source) === 'NestFactory'
                ) {
                    const name = node.arguments[0]
                        ? tokenName(node.arguments[0], source)
                        : undefined
                    if (name)
                        result.push({
                            module: name,
                            file: norm(relative(root, file)),
                        })
                }
                if (
                    hasBootstrapApi &&
                    callName === 'assertRequirementsMet' &&
                    node.arguments[0]
                ) {
                    const name = tokenName(node.arguments[0], source)
                    if (name)
                        result.push({
                            module: name,
                            file: norm(relative(root, file)),
                        })
                }
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    return [
        ...new Map(result.map((x) => [`${x.module}|${x.file}`, x])).values(),
    ]
}
function populateDependencyEdges(
    root: string,
    modules: ModuleRecord[],
    all: ClassRecord[],
    tokenTypes: Set<string>
): void {
    for (const mod of modules) {
        const add = (
            consumer: string,
            token: string,
            kind: DependencyEdge['kind'],
            file: string,
            depLine: number,
            index: number
        ): void => {
            mod.dependencyEdges.push({
                consumer,
                token,
                kind,
                file: norm(relative(root, file)),
                line: depLine,
                index,
            })
        }
        for (const controllerName of mod.controllers) {
            const controller = resolveClass(
                root,
                mod.classRecord,
                controllerName,
                all
            )
            if (!controller) continue
            for (const dep of dependencyList(controller, tokenTypes))
                if (!dep.optional)
                    add(
                        controllerName,
                        dep.token,
                        'controller',
                        controller.file,
                        dep.line,
                        dep.index
                    )
        }
        for (const provider of mod.providers) {
            if (provider.effectLayer)
                for (
                    let index = 0;
                    index < provider.effectRequires.length;
                    index += 1
                )
                    add(
                        provider.implementation ?? 'EffectLayer',
                        provider.effectRequires[index] ?? '',
                        'effect-layer',
                        mod.classRecord.file,
                        provider.line,
                        index
                    )
            if (provider.dependencies.length)
                for (
                    let index = 0;
                    index < provider.dependencies.length;
                    index += 1
                )
                    add(
                        `factory:${provider.tokens.join(',')}`,
                        provider.dependencies[index] ?? '',
                        'factory',
                        mod.classRecord.file,
                        provider.line,
                        index
                    )
            if (!provider.implementation) continue
            const implementation = resolveImplementation(
                root,
                mod.classRecord,
                provider.implementation,
                all
            )
            if (!implementation) continue
            for (const dep of dependencyList(implementation, tokenTypes))
                if (!dep.optional)
                    add(
                        provider.implementation,
                        dep.token,
                        'provider',
                        implementation.file,
                        dep.line,
                        dep.index
                    )
        }
    }
}
function depFindings(
    root: string,
    modules: ModuleRecord[],
    all: ClassRecord[],
    tokenTypes: Set<string>,
    roots: { module: string; file: string }[]
): Finding[] {
    const findings: Finding[] = []
    const moduleByName = new Map(modules.map((m) => [m.name, m]))
    const owners = new Map<string, ModuleRecord[]>()
    for (const mod of modules) {
        for (const provider of mod.providers)
            for (const token of provider.tokens) {
                if (!owners.has(token)) owners.set(token, [])
                owners.get(token)?.push(mod)
            }
    }
    const exportedTokens = (
        mod: ModuleRecord,
        seen = new Set<string>()
    ): Set<string> => {
        if (seen.has(mod.name)) return new Set()
        const next = new Set(seen)
        next.add(mod.name)
        const values = new Set<string>()
        for (const token of mod.exports) {
            const importedClass = resolveClass(
                root,
                mod.classRecord,
                token,
                all
            )
            const reExport = importedClass
                ? moduleByName.get(importedClass.name)
                : moduleByName.get(token)
            if (reExport)
                for (const value of exportedTokens(reExport, next))
                    values.add(value)
            else values.add(token)
        }
        return values
    }
    const rootReachable = new Set<string>()
    const visitModule = (mod: ModuleRecord): void => {
        if (rootReachable.has(mod.name)) return
        rootReachable.add(mod.name)
        for (const imported of mod.importRecords) visitModule(imported)
    }
    for (const appRoot of roots) {
        const rootClass = modules.find((m) => m.name === appRoot.module)
        if (rootClass) visitModule(rootClass)
    }
    const globalTokens = new Set<string>()
    for (const mod of modules)
        if (
            mod.global &&
            (rootReachable.size === 0 || rootReachable.has(mod.name))
        ) {
            for (const token of exportedTokens(mod)) globalTokens.add(token)
        }
    for (const mod of modules) {
        const directImports = mod.importRecords.length
            ? mod.importRecords
            : mod.imports
                  .map((name) => moduleByName.get(name))
                  .filter((x): x is ModuleRecord => !!x)
        const visible = new Set<string>([
            ...mod.providers.flatMap((p) => p.tokens),
            ...directImports.flatMap((m) => [...exportedTokens(m)]),
            ...globalTokens,
        ])
        const consumers: { name: string; file: string; deps: Dependency[] }[] =
            []
        for (const ctrl of mod.controllers) {
            const item = resolveClass(root, mod.classRecord, ctrl, all)
            if (item)
                consumers.push({
                    name: ctrl,
                    file: item.file,
                    deps: dependencyList(item, tokenTypes),
                })
        }
        for (const provider of mod.providers) {
            if (provider.dependencies.length > 0)
                consumers.push({
                    name: `factory provider in ${mod.name}`,
                    file: mod.file,
                    deps: provider.dependencies.map((token, index) => ({
                        token,
                        index,
                        optional: false,
                        explicit: true,
                        typeOnly: false,
                        erased: false,
                        line: provider.line,
                    })),
                })
            if (provider.effectLayer) {
                for (const token of provider.effectRequires) {
                    if (!visible.has(token))
                        findings.push({
                            id: 'NDE-001',
                            rule: 'effect-layer-requirement',
                            severity: owners.has(token) ? 'error' : 'warning',
                            title: 'Effect layer requirement is not visible',
                            message: `${provider.implementation ?? 'Effect Layer'} requires ${token} to build, but ${mod.name} cannot see that token.`,
                            file: mod.file,
                            line: provider.line,
                            project: mod.project,
                            confidence: owners.has(token)
                                ? 'high'
                                : 'unverified',
                            evidence: [
                                `Effect Layer requires: ${token}`,
                                `Module: ${mod.name}`,
                            ],
                            suggestions: [
                                `Import the module that exports ${token}.`,
                                'Ensure the provider is exported by its owning module.',
                                'Verify the layer is included in this module’s providers.',
                            ],
                        })
                }
            }
            if (!provider.implementation) continue
            const implementation = resolveImplementation(
                root,
                mod.classRecord,
                provider.implementation,
                all
            )
            if (implementation)
                consumers.push({
                    name: provider.implementation,
                    file: implementation.file,
                    deps: dependencyList(implementation, tokenTypes),
                })
        }
        const seen = new Set<string>()
        for (const consumer of consumers)
            for (const dep of consumer.deps) {
                const key = `${consumer.name}:${String(dep.index)}:${dep.token}`
                if (seen.has(key) || dep.optional) continue
                seen.add(key)
                if (dep.erased) {
                    findings.push({
                        id: 'NDI-002',
                        rule: 'erased-injection-token',
                        severity: 'error',
                        title: 'Constructor type does not provide a runtime injection token',
                        message: `${consumer.name} injects ${dep.token} by its TypeScript type, but that type is erased at runtime${dep.typeOnly ? ' because it is imported with import type' : '.'}`,
                        file: norm(relative(root, consumer.file)),
                        line: dep.line,
                        project: mod.project,
                        confidence: 'high',
                        evidence: [
                            `Consumer: ${consumer.name}`,
                            `Parameter index: ${String(dep.index)}`,
                            `Type: ${dep.token}`,
                        ],
                        suggestions: [
                            'Use a runtime class token, or add @Inject(TOKEN) for an interface, type alias, or symbol token.',
                            'Do not use import type for a class Nest must inject.',
                        ],
                    })
                    continue
                }
                if (visible.has(dep.token) || dep.token === 'Object') continue
                const foundOwners = owners.get(dep.token) ?? []
                const knownDefinition = all.find((c) => c.name === dep.token)
                const effectServiceTag =
                    knownDefinition?.node.heritageClauses?.some((clause) =>
                        clause.types.some((type) =>
                            type.expression
                                .getText(knownDefinition.source)
                                .includes('Context.Service')
                        )
                    ) ?? false
                if (
                    (!knownDefinition || effectServiceTag) &&
                    foundOwners.length === 0
                ) {
                    findings.push({
                        id: 'NDI-003',
                        rule: 'unverified-injection-token',
                        severity: 'warning',
                        title: 'Injection token could not be statically verified',
                        message: `${consumer.name} requires ${dep.token}, but the doctor could not find a static provider declaration. Dynamic modules or external packages may provide it.`,
                        file: norm(relative(root, consumer.file)),
                        line: dep.line,
                        project: mod.project,
                        confidence: 'unverified',
                        evidence: [
                            `Consumer: ${consumer.name}`,
                            `Token: ${dep.token}`,
                        ],
                        suggestions: [
                            'Verify the token is registered in this module or exported by an imported module.',
                            'Add runtime graph capture when dynamic registration is involved.',
                        ],
                    })
                    continue
                }
                const importedOwner = foundOwners.find((owner) =>
                    mod.importRecords.includes(owner)
                )
                const notExported =
                    importedOwner && !importedOwner.exports.includes(dep.token)
                const reason = notExported
                    ? `${dep.token} is provided by ${importedOwner.name} but is not exported.`
                    : foundOwners.length
                      ? `${dep.token} is registered in ${foundOwners.map((x) => x.name).join(', ')} but none of those modules is visible to ${mod.name}.`
                      : `${dep.token} is declared as a class/service but is not registered by a visible module.`
                findings.push({
                    id: notExported ? 'NDI-005' : 'NDI-001',
                    rule: notExported
                        ? 'provider-not-exported'
                        : 'missing-provider',
                    severity: 'error',
                    title: notExported
                        ? 'Provider is not exported by its module'
                        : 'Dependency is not visible in this module',
                    message: `${consumer.name} requires ${dep.token}. ${reason}`,
                    file: norm(relative(root, consumer.file)),
                    line: dep.line,
                    project: mod.project,
                    confidence: 'high',
                    evidence: [
                        `Consumer: ${consumer.name}`,
                        `Consumer module: ${mod.name}`,
                        `Parameter index: ${String(dep.index)}`,
                        `Token: ${dep.token}`,
                        ...foundOwners.map(
                            (x) => `Provider owner: ${x.name} (${x.file})`
                        ),
                    ],
                    suggestions: notExported
                        ? [
                              `Add ${dep.token} to the exports of ${importedOwner.name}.`,
                              `Or register the provider in ${mod.name} if it is intentionally local.`,
                          ]
                        : foundOwners.length
                          ? [
                                `Import the module that owns ${dep.token} into ${mod.name}.`,
                                'If the provider belongs to another feature, expose it through that feature module’s public exports.',
                            ]
                          : [
                                `Register ${dep.token} in the providers array of ${mod.name}.`,
                                'If it is provided by an Effect Layer, ensure that Layer is registered in this module or an imported module.',
                            ],
                })
            }
    }
    return findings
}
function folderFindings(
    root: string,
    classes: ClassRecord[],
    modules: ModuleRecord[]
): Finding[] {
    const findings: Finding[] = []
    const registeredControllers = new Set(
        modules.flatMap((m) =>
            m.controllers.map((name) => {
                const cls = resolveClass(root, m.classRecord, name, classes)
                return cls ? `${cls.file}:${cls.name}` : name
            })
        )
    )
    for (const record of classes.filter(
        (c) =>
            c.kind === 'controller' &&
            norm(relative(root, c.file)).startsWith('apps/api/')
    )) {
        const key = `${record.file}:${record.name}`
        if (!registeredControllers.has(key))
            findings.push({
                id: 'NAR-001',
                rule: 'controller-not-registered',
                severity: 'warning',
                title: 'Controller is not registered in a Nest module',
                message: `${record.name} has @Controller() but was not found in any scanned module controllers array.`,
                file: norm(relative(root, record.file)),
                line: lineOf(record.node),
                project: projectOf(root, record.file),
                confidence: 'high',
                suggestions: [
                    `Add ${record.name} to the controllers array of its owning module.`,
                    'If the controller is conditionally registered, document the dynamic registration or exclude it in nest-doctor.config.',
                ],
            })
        const rel = norm(relative(root, record.file))
        if (rel.includes('/modules/') && !rel.includes('/controllers/'))
            findings.push({
                id: 'NAR-002',
                rule: 'controller-folder-placement',
                severity: 'warning',
                title: 'Controller is outside the controllers folder',
                message: `${record.name} is located under a module but not in its controllers/ scope.`,
                file: rel,
                line: lineOf(record.node),
                project: projectOf(root, record.file),
                confidence: 'inferred',
                suggestions: [
                    'Move the controller into the module’s controllers/ folder, keeping its spec beside it.',
                    'Configure an exception if this placement is intentional.',
                ],
            })
    }
    return findings
}
function sourceImportTarget(
    root: string,
    file: string,
    spec: string
): string | undefined {
    const rel = norm(relative(root, file))
    const sourceRoot = /^(apps\/api\/(?:shared|tier\/[^/]+)\/src)\//.exec(
        rel
    )?.[1]
    let base: string | undefined
    if (spec.startsWith('@/') && sourceRoot)
        base = resolve(root, sourceRoot, spec.slice(2))
    else if (spec.startsWith('@deployer/shared/'))
        base = resolve(
            root,
            'apps/api/shared/src',
            spec.slice('@deployer/shared/'.length)
        )
    else if (spec.startsWith('.')) base = resolve(dirname(file), spec)
    else {
        const resolved = ts.resolveModuleName(
            spec,
            file,
            {
                moduleResolution: ts.ModuleResolutionKind.Bundler,
                module: ts.ModuleKind.ESNext,
                target: ts.ScriptTarget.ES2022,
            },
            ts.sys
        ).resolvedModule?.resolvedFileName
        if (resolved) return resolve(resolved)
    }
    if (!base) return undefined
    for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.mts`,
        resolve(base, 'index.ts'),
    ]) {
        if (existsSync(candidate)) return resolve(candidate)
    }
    return undefined
}
function architectureFindings(
    root: string,
    files: string[],
    modules: ModuleRecord[]
): Finding[] {
    const findings: Finding[] = []
    for (const file of files) {
        const rel = norm(relative(root, file))
        const sourceRoot = /^(apps\/api\/(?:shared|tier\/[^/]+)\/src)\//.exec(
            rel
        )?.[1]
        if (!sourceRoot) continue
        const source = ts.createSourceFile(
            file,
            readFileSync(file, 'utf8'),
            ts.ScriptTarget.Latest,
            true
        )
        const visit = (node: ts.Node): void => {
            if (
                ts.isImportDeclaration(node) &&
                ts.isStringLiteral(node.moduleSpecifier)
            ) {
                const target = sourceImportTarget(
                    root,
                    file,
                    node.moduleSpecifier.text
                )
                if (target) {
                    const targetRel = norm(relative(root, target))
                    const targetRoot =
                        /^(apps\/api\/(?:shared|tier\/[^/]+)\/src)\//.exec(
                            targetRel
                        )?.[1]
                    if (targetRoot && targetRoot !== sourceRoot) {
                        const fromShared = sourceRoot === 'apps/api/shared/src'
                        const toShared = targetRoot === 'apps/api/shared/src'
                        if (fromShared || !toShared) {
                            findings.push({
                                id: 'NAR-003',
                                rule: 'cross-service-source-import',
                                severity: 'error',
                                title: 'Import crosses an API service boundary',
                                message: `${rel} imports ${targetRel}. Shared is the API base; peer services must communicate through contracts and ServiceClients.`,
                                file: rel,
                                line: lineOf(node),
                                project: projectOf(root, file),
                                confidence: 'high',
                                evidence: [
                                    `Source root: ${sourceRoot}`,
                                    `Target root: ${targetRoot}`,
                                    `Specifier: ${node.moduleSpecifier.text}`,
                                ],
                                suggestions: fromShared
                                    ? [
                                          'Move the shared concept into apps/api/shared/src/core or a shared package.',
                                          'Do not make shared depend on an application or service.',
                                      ]
                                    : [
                                          'Replace the peer implementation import with its public contract and ServiceClients.',
                                          'Move truly shared code into apps/api/shared/src.',
                                      ],
                            })
                        }
                    }
                }
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    for (const mod of modules) {
        const seen = new Set<string>()
        for (const provider of mod.providers)
            for (const token of provider.tokens) {
                if (seen.has(token))
                    findings.push({
                        id: 'NAR-004',
                        rule: 'duplicate-provider-token',
                        severity: 'warning',
                        title: 'Provider token is registered more than once',
                        message: `${token} appears multiple times in the providers list of ${mod.name}.`,
                        file: mod.file,
                        line: provider.line,
                        project: mod.project,
                        confidence: 'high',
                        evidence: [`Module: ${mod.name}`, `Token: ${token}`],
                        suggestions: [
                            'Keep one registration for the token, or use useExisting when the second token should alias an existing provider.',
                        ],
                    })
                seen.add(token)
            }
        const rel = mod.file
        const marker = '/modules/'
        const at = rel.indexOf(marker)
        if (at >= 0) {
            const tail = rel.slice(at + marker.length).split('/')
            if (tail.length > 2 && tail[0] === tail[1])
                findings.push({
                    id: 'NAR-005',
                    rule: 'repeated-module-folder',
                    severity: 'warning',
                    title: 'Module folder repeats its parent scope',
                    message: `${rel} contains modules/${tail[0] ?? ''}/${tail[1] ?? ''}/. The repeated folder has no independent ownership.`,
                    file: rel,
                    line: mod.line,
                    project: mod.project,
                    confidence: 'inferred',
                    suggestions: [
                        'Move the files into the first module scope folder.',
                        'Keep one folder per concept, following docs/architecture/19-file-structure.md.',
                    ],
                })
        }
    }
    return findings
}
function circularFindings(root: string, modules: ModuleRecord[]): Finding[] {
    const findings: Finding[] = []
    const state = new Map<string, number>()
    const stack: ModuleRecord[] = []
    const done = new Set<string>()
    const visit = (node: ModuleRecord): void => {
        state.set(node.name, 1)
        stack.push(node)
        for (const next of node.importRecords) {
            if (state.get(next.name) === 1) {
                const cycle = stack
                    .slice(stack.findIndex((x) => x.name === next.name))
                    .concat(next)
                const key = cycle.map((x) => x.name).join(' -> ')
                if (!done.has(key)) {
                    done.add(key)
                    findings.push({
                        id: 'NMD-001',
                        rule: 'module-import-cycle',
                        severity: 'warning',
                        title: 'Circular Nest module imports',
                        message: cycle.map((x) => x.name).join(' -> '),
                        file: node.file,
                        line: node.line,
                        project: node.project,
                        confidence: 'high',
                        evidence: cycle.map((x) => `${x.name}: ${x.file}`),
                        suggestions: [
                            'Remove the cycle by extracting the shared provider into a third module.',
                            'If this is intentional, use forwardRef() on both sides and document why the cycle is necessary.',
                        ],
                    })
                }
            } else if (!state.has(next.name)) visit(next)
        }
        stack.pop()
        state.set(node.name, 2)
    }
    for (const module of modules) if (!state.has(module.name)) visit(module)
    return findings
}

export interface DoctorConfig {
    exclude?: string[]
    ignore?: string[]
    rules?: Record<string, Severity | 'off'>
}
function globMatch(path: string, pattern: string): boolean {
    const slash = String.fromCharCode(92)
    let expression = '^'
    for (let index = 0; index < pattern.length; index += 1) {
        const char = pattern[index] ?? ''
        if (char === '*') {
            if (pattern[index + 1] === '*') {
                expression += '.*'
                index += 1
            } else expression += '[^/]*'
        } else if (char === '?') expression += '[^/]'
        else {
            if ('.+^$()|[]{}'.includes(char)) expression += slash
            expression += char
        }
    }
    expression += '$'
    return new RegExp(expression).test(path)
}
export function analyzeRepository(
    rootInput: string,
    projectFilter?: string
): AnalysisResult {
    const root = resolve(rootInput)
    const configPath = resolve(root, 'nest-doctor.config.json')
    let config: DoctorConfig = {}
    if (existsSync(configPath)) {
        try {
            config = JSON.parse(
                readFileSync(configPath, 'utf8')
            ) as DoctorConfig
        } catch (error) {
            throw new Error(
                `Invalid nest-doctor.config.json: ${String(error)}`,
                { cause: error }
            )
        }
    }
    const scanDirs = ['apps', 'packages']
        .map((p) => resolve(root, p))
        .filter(existsSync)
    const files = scanDirs
        .flatMap((dir) => walk(dir))
        .filter((file) => {
            const rel = norm(relative(root, file))
            return !(config.exclude ?? []).some((pattern) =>
                globMatch(rel, pattern)
            )
        })
    let selected = files
    if (projectFilter) {
        const aliases = new Map<string, string>()
        for (const project of new Set(
            files.map((file) => projectOf(root, file))
        )) {
            aliases.set(project, project)
            const segment = project.split('/').at(-1)
            if (segment) aliases.set(segment, project)
            if (project.startsWith('apps/api/tier/')) {
                const service = project.split('/')[3]
                if (service) aliases.set(`svc-${service}`, project)
            }
            const manifest = resolve(root, project, 'package.json')
            if (existsSync(manifest)) {
                try {
                    const name = (
                        JSON.parse(readFileSync(manifest, 'utf8')) as {
                            name?: string
                        }
                    ).name
                    if (name) aliases.set(name, project)
                } catch {
                    // A malformed or non-JSON package manifest must not break source discovery.
                }
            }
        }
        const target = aliases.get(projectFilter)
        const match = target
            ? files.filter((file) => projectOf(root, file) === target)
            : files.filter((file) =>
                  projectOf(root, file).includes(projectFilter)
              )
        const isApiTier = target?.startsWith('apps/api/tier/') ?? false
        selected = isApiTier
            ? files.filter((file) => {
                  const project = projectOf(root, file)
                  return (
                      project === target ||
                      project === 'apps/api/shared' ||
                      project.startsWith('packages/')
                  )
              })
            : match
    }
    const classes = classRecords(selected)
    const typeNames = new Set<string>()
    for (const file of selected) {
        const source = ts.createSourceFile(
            file,
            readFileSync(file, 'utf8'),
            ts.ScriptTarget.Latest,
            true
        )
        const visit = (node: ts.Node): void => {
            if (
                ts.isInterfaceDeclaration(node) ||
                ts.isTypeAliasDeclaration(node)
            ) {
                typeNames.add(node.name.text)
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    const modules = classes
        .filter((c) => c.kind === 'module')
        .map((c) => metadataFor(c, root, classes))
        .filter((x): x is ModuleRecord => !!x)
    const moduleIndex = new Map(modules.map((m) => [m.name, m]))
    for (const module of modules) {
        module.importRecords = module.imports
            .map((name) => {
                const cls = resolveClass(
                    root,
                    module.classRecord,
                    name,
                    classes
                )
                return cls ? moduleIndex.get(cls.name) : moduleIndex.get(name)
            })
            .filter((x): x is ModuleRecord => !!x)
    }
    const roots = rootsFrom(selected, root)
    populateDependencyEdges(root, modules, classes, typeNames)
    const findings = [
        ...depFindings(root, modules, classes, typeNames, roots),
        ...folderFindings(root, classes, modules),
        ...architectureFindings(root, selected, modules),
        ...circularFindings(root, modules),
    ]
    const sorted = findings
        .filter(
            (f) =>
                !(config.ignore ?? []).some((pattern) =>
                    globMatch(f.file ?? '', pattern)
                )
        )
        .filter((f) => config.rules?.[f.rule] !== 'off')
        .map((f) => {
            const override = config.rules?.[f.rule]
            return {
                ...f,
                severity:
                    override !== undefined && override !== 'off'
                        ? override
                        : f.severity,
            }
        })
        .sort(
            (a, b) =>
                (a.file ?? '').localeCompare(b.file ?? '') ||
                (a.line ?? 0) - (b.line ?? 0) ||
                a.rule.localeCompare(b.rule)
        )
    return {
        root,
        scannedFiles: selected.length,
        modules: modules.map(
            ({ classRecord: _c, importRecords: _i, ...rest }) => rest
        ),
        findings: sorted,
        roots,
    }
}

export interface RuntimeLogFinding {
    provider?: string
    token?: string
    index?: number
    module?: string
    lookedIn: string[]
    foundIn: string[]
    exception: string
}
export function parseNestRuntimeLog(input: string): RuntimeLogFinding[] {
    const lines = input.split(/\r?\n/)
    const lookups = new Map<string, RuntimeLogFinding>()
    let currentProvider = ''
    for (const line of lines) {
        const resolving =
            /Resolving dependency (.+?) in the (.+?) provider/.exec(line)
        if (resolving) {
            currentProvider = resolving[2] ?? ''
            const token = (resolving[1] ?? '').trim()
            const key = `${currentProvider}|${token}`
            lookups.set(key, {
                provider: currentProvider,
                token,
                lookedIn: [],
                foundIn: [],
                exception: '',
            })
            continue
        }
        const looking = /Looking for (.+?) in (.+?)(?:\s*$)/.exec(line)
        if (looking && currentProvider) {
            const token = (looking[1] ?? '').trim()
            const module = (looking[2] ?? '').trim()
            const key = `${currentProvider}|${token}`
            const item = lookups.get(key)
            if (item && !item.lookedIn.includes(module))
                item.lookedIn.push(module)
            continue
        }
        const found = /Found (.+?) in (.+?)(?:\s*$)/.exec(line)
        if (found) {
            const token = (found[1] ?? '').trim()
            const module = (found[2] ?? '').trim()
            for (const item of lookups.values())
                if (item.token === token && !item.foundIn.includes(module))
                    item.foundIn.push(module)
            continue
        }
        if (
            line.includes('UnknownDependenciesException') ||
            line.includes("Nest can't resolve dependencies")
        ) {
            const provider = /dependencies of the ([^( ]+)/.exec(line)?.[1]
            const token = /argument (.+?) at index \[(\d+)\]/.exec(line)
            const entry = [...lookups.values()]
                .reverse()
                .find(
                    (x) =>
                        (!provider || x.provider === provider) &&
                        (!token || x.token === token[1])
                ) ?? {
                provider,
                token: token?.[1],
                lookedIn: [],
                foundIn: [],
                exception: '',
            }
            entry.provider = provider ?? entry.provider
            entry.token = token?.[1] ?? entry.token
            entry.index = token ? Number(token[2]) : undefined
            entry.exception = line.trim()
            const module = /available in the (.+?) module/.exec(line)?.[1]
            entry.module = module
            const key = `${entry.provider ?? ''}|${entry.token ?? ''}`
            lookups.set(key, entry)
        }
    }
    return [...lookups.values()].filter(
        (x) => x.exception || (x.lookedIn.length > 0 && x.foundIn.length === 0)
    )
}
export function runtimeFindings(parsed: RuntimeLogFinding[]): Finding[] {
    return parsed.map((item) => ({
        id: 'NRT-001',
        rule: 'runtime-unresolved-dependency',
        severity: 'error',
        title: 'Nest could not resolve a dependency',
        message: `${item.provider ?? 'Unknown provider'} requires ${item.token ?? 'an unknown token'}${item.index === undefined ? '' : ` at constructor parameter ${String(item.index)}`}.`,
        file: undefined,
        project: undefined,
        confidence: 'confirmed',
        evidence: [
            item.module ? `Nest module: ${item.module}` : '',
            ...item.lookedIn.map((x) => `Searched: ${x}`),
            ...item.foundIn.map((x) => `Found: ${x}`),
            item.exception,
        ].filter(Boolean),
        suggestions: [
            'Register the token in the consuming module or import the module that owns it.',
            'If provided by another module, verify that the provider is exported.',
            'If this is an Effect service, verify that its Layer is present in the runtime providers and its requires are visible.',
        ],
    }))
}
export function toSarif(findings: Finding[]): object {
    const rules = [...new Set(findings.map((f) => f.rule))].map((id) => ({
        id,
        shortDescription: { text: id.replace(/-/g, ' ') },
    }))
    return {
        version: '2.1.0',
        $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
        runs: [
            {
                tool: {
                    driver: {
                        name: 'Nest Doctor',
                        informationUri:
                            'https://github.com/n0safe-labs/deployer',
                        rules,
                    },
                },
                results: findings.map((f) => ({
                    ruleId: f.rule,
                    level:
                        f.severity === 'error'
                            ? 'error'
                            : f.severity === 'warning'
                              ? 'warning'
                              : 'note',
                    message: {
                        text: `${f.message}${f.suggestions.length > 0 ? `\nSuggested fixes:\n- ${f.suggestions.join('\n- ')}` : ''}`,
                    },
                    locations: f.file
                        ? [
                              {
                                  physicalLocation: {
                                      artifactLocation: { uri: f.file },
                                      region: f.line
                                          ? { startLine: f.line }
                                          : undefined,
                                  },
                              },
                          ]
                        : undefined,
                    properties: {
                        id: f.id,
                        confidence: f.confidence,
                        evidence: f.evidence ?? [],
                    },
                })),
            },
        ],
    }
}
export function toMermaid(modules: ModuleNode[]): string {
    const lines = ['flowchart TD']
    const ids = new Map(modules.map((m, i) => [m.file, `M${String(i)}`]))
    const providerIds = new Map<string, string>()
    const controllerIds = new Map<string, string>()
    modules.forEach((mod, i) => {
        const moduleId = ids.get(mod.file) ?? `M${String(i)}`
        lines.push(`  ${moduleId}["${mod.name.replace(/"/g, "'")}"]`)
        mod.providers.forEach((provider, j) => {
            const providerId = `P${String(i)}_${String(j)}`
            const label = provider.tokens.join(', ').replace(/"/g, "'")
            providerIds.set(
                `${mod.file}|${provider.tokens.join(',')}`,
                providerId
            )
            if (provider.implementation)
                providerIds.set(
                    `${mod.file}|${provider.implementation}`,
                    providerId
                )
            if (provider.effectLayer || provider.dependencies.length)
                providerIds.set(
                    `${mod.file}|factory:${provider.tokens.join(',')}`,
                    providerId
                )
            for (const token of provider.tokens)
                if (!providerIds.has(`token|${token}`))
                    providerIds.set(`token|${token}`, providerId)
            lines.push(`  ${providerId}["Provider: ${label}"]`)
            lines.push(`  ${moduleId} --> ${providerId}`)
        })
        mod.controllers.forEach((controller, j) => {
            const controllerId = `C${String(i)}_${String(j)}`
            controllerIds.set(`${mod.file}|${controller}`, controllerId)
            lines.push(
                `  ${controllerId}["Controller: ${controller.replace(/"/g, "'")}"]`
            )
            lines.push(`  ${moduleId} --> ${controllerId}`)
        })
        mod.routes.forEach((route, j) => {
            const controllerId = controllerIds.get(
                `${mod.file}|${route.controller}`
            )
            const routeId = `R${String(i)}_${String(j)}`
            lines.push(
                `  ${routeId}["${route.verb} ${route.path.replace(/"/g, "'")}"]`
            )
            if (controllerId !== undefined)
                lines.push(`  ${controllerId} --> ${routeId}`)
        })
    })
    modules.forEach((mod, i) => {
        const moduleId = ids.get(mod.file) ?? `M${String(i)}`
        mod.importFiles.forEach((targetFile) => {
            const target = ids.get(targetFile)
            if (target !== undefined) lines.push(`  ${moduleId} --> ${target}`)
        })
        for (const edge of mod.dependencyEdges) {
            const from =
                edge.kind === 'controller'
                    ? controllerIds.get(`${mod.file}|${edge.consumer}`)
                    : edge.kind === 'factory' || edge.kind === 'effect-layer'
                      ? (() => {
                            const factoryProvider = mod.providers.find(
                                (p) =>
                                    p.dependencies.includes(edge.token) ||
                                    p.effectRequires.includes(edge.token)
                            )
                            const factoryTokens =
                                factoryProvider === undefined
                                    ? ''
                                    : factoryProvider.tokens.join(',')
                            return providerIds.get(
                                `${mod.file}|factory:${factoryTokens}`
                            )
                        })()
                      : (providerIds.get(`${mod.file}|${edge.consumer}`) ??
                        providerIds.get(`token|${edge.consumer}`))
            const to =
                providerIds.get(`token|${edge.token}`) ??
                `T${String(i)}_${String(Math.abs(edge.token.split('').reduce((n, c) => n * 31 + c.charCodeAt(0), 0)))}`
            if (!providerIds.has(`token|${edge.token}`))
                lines.push(`  ${to}["Token: ${edge.token.replace(/"/g, "'")}"]`)
            if (from !== undefined) lines.push(`  ${from} -.-> ${to}`)
        }
    })
    return lines.join('\n')
}
export function renderTerminal(result: AnalysisResult): string {
    const errors = result.findings.filter((f) => f.severity === 'error').length
    const warnings = result.findings.filter(
        (f) => f.severity === 'warning'
    ).length
    const out = [
        'Nest Doctor',
        `Scanned ${String(result.scannedFiles)} source files; discovered ${String(result.modules.length)} Nest modules and ${String(result.roots.length)} bootstrap roots.`,
        `Findings: ${String(errors)} error(s), ${String(warnings)} warning(s), ${String(result.findings.length - errors - warnings)} info.`,
    ]
    for (const f of result.findings) {
        out.push('')
        out.push(`[${f.severity.toUpperCase()}] ${f.id} ${f.title}`)
        if (f.file)
            out.push(`  at ${f.file}${f.line ? `:${String(f.line)}` : ''}`)
        out.push(`  ${f.message}`)
        for (const item of f.evidence ?? []) out.push(`  evidence: ${item}`)
        for (const suggestion of f.suggestions) out.push(`  fix: ${suggestion}`)
        out.push(`  confidence: ${f.confidence}`)
    }
    if (result.findings.length === 0)
        out.push(
            '',
            'No statically detectable dependency or structure issues found.'
        )
    out.push(
        '',
        'Note: static analysis cannot prove dynamic-module or runtime factory behavior. Use the runtime log parser or runtime graph capture for those cases.'
    )
    return out.join('\n')
}
