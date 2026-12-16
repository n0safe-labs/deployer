/**
 * Bounded XML parsing and canonicalization for SAML 2.0.
 *
 * ── WHY A SMALL OWN PARSER ──────────────────────────────────────────────────
 * SAML responses are attacker-controlled XML from the IdP, and the platform has no XML dependency. A full XML stack is a
 * large attack surface (DTD/entity expansion, external entities, XPath, XSLT); the SAML we must read is a constrained
 * subset: elements, attributes, text, a fixed set of XML escapes and the two XML-DSig canonicalization algorithms. The
 * parser refuses DTDs, entities, processing instructions, comments in signed content and unreasonable nesting/size, and
 * the canonicalizer only emits the subset it can render deterministically. An unsupported signature feature is refused
 * rather than accepted insecurely (see `saml-assertion.ts`).
 */

export const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace'
export const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/'
export const C14N_EXCLUSIVE = 'http://www.w3.org/2001/10/xml-exc-c14n#'
export const C14N_INCLUSIVE = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'

export type SamlXmlErrorCode =
    'xml_invalid' | 'xml_unsafe' | 'xml_too_large' | 'xml_too_deep'

export class SamlXmlError extends Error {
    readonly code: SamlXmlErrorCode

    constructor(code: SamlXmlErrorCode, message: string) {
        super(message)
        this.name = 'SamlXmlError'
        this.code = code
    }
}

export interface SamlXmlAttribute {
    readonly name: string
    readonly prefix: string
    readonly localName: string
    readonly value: string
    readonly namespaceURI: string
}

export interface SamlXmlText {
    readonly type: 'text'
    readonly value: string
}

export interface SamlXmlElement {
    readonly type: 'element'
    readonly name: string
    readonly prefix: string
    readonly localName: string
    readonly namespaceURI: string
    readonly attributes: readonly SamlXmlAttribute[]
    readonly children: readonly (SamlXmlElement | SamlXmlText)[]
    readonly parent: SamlXmlElement | null
}

export type SamlXmlNode = SamlXmlElement | SamlXmlText

export interface ParseXmlLimits {
    readonly maxBytes?: number
    readonly maxDepth?: number
    readonly maxNodes?: number
}

const DEFAULT_LIMITS = {
    maxBytes: 256 * 1024,
    maxDepth: 64,
    maxNodes: 50_000,
} as const

const NAME_START = /[A-Za-z_:]/
const NAME_CHAR = /[A-Za-z0-9_.:-]/

function isWhitespace(char: string): boolean {
    return char === ' ' || char === '\t' || char === '\n' || char === '\r'
}

function isXmlnsAttribute(name: string): boolean {
    return name === 'xmlns' || name.startsWith('xmlns:')
}

function splitQName(name: string): { prefix: string; localName: string } {
    const colon = name.indexOf(':')
    if (colon < 0) return { prefix: '', localName: name }
    if (name.includes(':', colon + 1)) {
        throw new SamlXmlError(
            'xml_invalid',
            `invalid qualified name "${name}"`
        )
    }
    const prefix = name.slice(0, colon)
    const localName = name.slice(colon + 1)
    if (prefix === '' || localName === '') {
        throw new SamlXmlError(
            'xml_invalid',
            `invalid qualified name "${name}"`
        )
    }
    return { prefix, localName }
}

function decodeEntities(raw: string, inAttribute: boolean): string {
    if (!raw.includes('&')) return raw
    let result = ''
    let index = 0
    while (index < raw.length) {
        const char = raw.charAt(index)
        if (char !== '&') {
            result += char
            index += 1
            continue
        }
        const semicolon = raw.indexOf(';', index + 1)
        if (semicolon < 0) {
            throw new SamlXmlError('xml_invalid', 'unterminated XML entity')
        }
        const entity = raw.slice(index + 1, semicolon)
        let decoded: string
        if (entity === 'amp') decoded = '&'
        else if (entity === 'lt') decoded = '<'
        else if (entity === 'gt') decoded = '>'
        else if (entity === 'quot') decoded = '"'
        else if (entity === 'apos') decoded = "'"
        else if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const codePoint = Number.parseInt(entity.slice(2), 16)
            if (
                !Number.isFinite(codePoint) ||
                codePoint <= 0 ||
                codePoint > 0x10ffff
            ) {
                throw new SamlXmlError(
                    'xml_invalid',
                    'invalid numeric XML entity'
                )
            }
            decoded = String.fromCodePoint(codePoint)
        } else if (entity.startsWith('#')) {
            const codePoint = Number.parseInt(entity.slice(1), 10)
            if (
                !Number.isFinite(codePoint) ||
                codePoint <= 0 ||
                codePoint > 0x10ffff
            ) {
                throw new SamlXmlError(
                    'xml_invalid',
                    'invalid numeric XML entity'
                )
            }
            decoded = String.fromCodePoint(codePoint)
        } else {
            throw new SamlXmlError(
                'xml_unsafe',
                `unsupported XML entity "&${entity};" (custom entities are refused)`
            )
        }
        if (inAttribute && (decoded === '<' || decoded === '\u0000')) {
            throw new SamlXmlError(
                'xml_invalid',
                'invalid attribute entity value'
            )
        }
        result += decoded
        index = semicolon + 1
    }
    return result
}

function parseName(
    source: string,
    start: number
): { name: string; end: number } {
    if (start >= source.length || !NAME_START.test(source.charAt(start))) {
        throw new SamlXmlError('xml_invalid', 'expected an XML name')
    }
    let end = start + 1
    while (end < source.length && NAME_CHAR.test(source.charAt(end))) end += 1
    return { name: source.slice(start, end), end }
}

interface OpenElement {
    readonly element: SamlXmlElement
    readonly namespaces: ReadonlyMap<string, string>
}

function createElement(input: {
    readonly name: string
    readonly attributes: readonly {
        readonly name: string
        readonly value: string
    }[]
    readonly parent: SamlXmlElement | null
    readonly parentNamespaces: ReadonlyMap<string, string>
}): { element: SamlXmlElement; namespaces: Map<string, string> } {
    const namespaces = new Map(input.parentNamespaces)
    for (const attribute of input.attributes) {
        if (attribute.name === 'xmlns') {
            namespaces.set('', attribute.value)
        } else if (attribute.name.startsWith('xmlns:')) {
            const prefix = attribute.name.slice('xmlns:'.length)
            if (prefix === '') {
                throw new SamlXmlError('xml_invalid', 'empty namespace prefix')
            }
            if (attribute.value === '') {
                throw new SamlXmlError(
                    'xml_invalid',
                    `namespace prefix "${prefix}" cannot be undeclared`
                )
            }
            namespaces.set(prefix, attribute.value)
        }
    }
    const { prefix, localName } = splitQName(input.name)
    let namespaceURI: string
    if (prefix === '') {
        namespaceURI = namespaces.get('') ?? ''
    } else if (prefix === 'xml') {
        namespaceURI = XML_NAMESPACE
    } else {
        const bound = namespaces.get(prefix)
        if (bound === undefined) {
            throw new SamlXmlError(
                'xml_invalid',
                `unbound namespace prefix "${prefix}" on <${input.name}>`
            )
        }
        namespaceURI = bound
    }
    const seen = new Set<string>()
    const attributes: SamlXmlAttribute[] = []
    for (const attribute of input.attributes) {
        if (seen.has(attribute.name)) {
            throw new SamlXmlError(
                'xml_invalid',
                `duplicate attribute "${attribute.name}"`
            )
        }
        seen.add(attribute.name)
        const parts = splitQName(attribute.name)
        let attrNamespace: string
        if (attribute.name === 'xmlns' || parts.prefix === 'xmlns') {
            attrNamespace = XMLNS_NAMESPACE
        } else if (parts.prefix === '') {
            attrNamespace = ''
        } else if (parts.prefix === 'xml') {
            attrNamespace = XML_NAMESPACE
        } else {
            const bound = namespaces.get(parts.prefix)
            if (bound === undefined) {
                throw new SamlXmlError(
                    'xml_invalid',
                    `unbound namespace prefix "${parts.prefix}" on attribute "${attribute.name}"`
                )
            }
            attrNamespace = bound
        }
        attributes.push({
            name: attribute.name,
            prefix: parts.prefix,
            localName: parts.localName,
            value: attribute.value,
            namespaceURI: attrNamespace,
        })
    }
    const element: SamlXmlElement = {
        type: 'element',
        name: input.name,
        prefix,
        localName,
        namespaceURI,
        attributes,
        children: [],
        parent: input.parent,
    }
    return { element, namespaces }
}

/** Parse XML into a small bounded element tree. DTDs/entities/PIs (other than a leading XML declaration) are refused. */
export function parseSamlXml(
    xml: string,
    limits: ParseXmlLimits = {}
): SamlXmlElement {
    const maxBytes = limits.maxBytes ?? DEFAULT_LIMITS.maxBytes
    const maxDepth = limits.maxDepth ?? DEFAULT_LIMITS.maxDepth
    const maxNodes = limits.maxNodes ?? DEFAULT_LIMITS.maxNodes
    if (typeof xml !== 'string' || xml.length === 0) {
        throw new SamlXmlError('xml_invalid', 'XML document is empty')
    }
    if (Buffer.byteLength(xml, 'utf8') > maxBytes) {
        throw new SamlXmlError('xml_too_large', 'XML document is too large')
    }
    // No DTDs, entities, notation or element declarations anywhere in the document.
    if (/<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i.test(xml)) {
        throw new SamlXmlError(
            'xml_unsafe',
            'XML DTDs and entity declarations are refused'
        )
    }
    const source = xml.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

    let index = 0
    let nodes = 0
    let root: SamlXmlElement | null = null
    const stack: OpenElement[] = []

    const appendNode = (node: SamlXmlElement | SamlXmlText): void => {
        const parent = stack[stack.length - 1]
        if (parent === undefined) {
            throw new SamlXmlError('xml_invalid', 'node has no parent element')
        }
        // `children` is readonly on the public type; this cast is local to construction.
        ;(parent.element.children as (SamlXmlElement | SamlXmlText)[]).push(
            node
        )
    }

    const skipWhitespace = (): void => {
        while (index < source.length && isWhitespace(source.charAt(index))) {
            index += 1
        }
    }

    while (index < source.length) {
        const char = source.charAt(index)
        if (char === '<') {
            if (source.startsWith('<!--', index)) {
                const end = source.indexOf('-->', index + 4)
                if (end < 0) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'unterminated XML comment'
                    )
                }
                index = end + 3
                continue
            }
            if (source.startsWith('<![CDATA[', index)) {
                if (stack.length === 0) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'CDATA outside the root element'
                    )
                }
                const end = source.indexOf(']]>', index + 9)
                if (end < 0) {
                    throw new SamlXmlError('xml_invalid', 'unterminated CDATA')
                }
                nodes += 1
                if (nodes > maxNodes) {
                    throw new SamlXmlError(
                        'xml_too_large',
                        'XML node limit exceeded'
                    )
                }
                appendNode({
                    type: 'text',
                    value: source.slice(index + 9, end),
                })
                index = end + 3
                continue
            }
            if (source.startsWith('<?', index)) {
                const end = source.indexOf('?>', index + 2)
                if (end < 0) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'unterminated processing instruction'
                    )
                }
                const body = source.slice(index + 2, end)
                const isDeclaration = /^xml(?:\s|$)/i.test(body)
                if (!isDeclaration || root !== null || stack.length > 0) {
                    throw new SamlXmlError(
                        'xml_unsafe',
                        'processing instructions are refused'
                    )
                }
                index = end + 2
                continue
            }
            if (source.startsWith('<!', index)) {
                throw new SamlXmlError(
                    'xml_unsafe',
                    'XML declarations are refused'
                )
            }
            if (source.startsWith('</', index)) {
                const closing = parseName(source, index + 2)
                index = closing.end
                skipWhitespace()
                if (source[index] !== '>') {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'malformed closing tag'
                    )
                }
                index += 1
                const open = stack.pop()
                if (open?.element.name !== closing.name) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        `mismatched closing tag </${closing.name}>`
                    )
                }
                continue
            }
            const opening = parseName(source, index + 1)
            index = opening.end
            const rawAttributes: { name: string; value: string }[] = []
            let selfClosing = false
            for (;;) {
                const before = index
                while (
                    index < source.length &&
                    isWhitespace(source.charAt(index))
                ) {
                    index += 1
                }
                if (source[index] === '>') {
                    index += 1
                    break
                }
                if (source.startsWith('/>', index)) {
                    selfClosing = true
                    index += 2
                    break
                }
                if (index === before) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'attributes must be separated by whitespace'
                    )
                }
                const attributeName = parseName(source, index)
                index = attributeName.end
                skipWhitespace()
                if (source[index] !== '=') {
                    throw new SamlXmlError(
                        'xml_invalid',
                        `attribute "${attributeName.name}" has no value`
                    )
                }
                index += 1
                skipWhitespace()
                const quote = source[index]
                if (quote !== '"' && quote !== "'") {
                    throw new SamlXmlError(
                        'xml_invalid',
                        `attribute "${attributeName.name}" is not quoted`
                    )
                }
                index += 1
                const valueStart = index
                const valueEnd = source.indexOf(quote, valueStart)
                if (valueEnd < 0) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        `unterminated value for attribute "${attributeName.name}"`
                    )
                }
                const rawValue = source.slice(valueStart, valueEnd)
                if (rawValue.includes('<')) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'attribute value contains an unescaped <'
                    )
                }
                rawAttributes.push({
                    name: attributeName.name,
                    value: decodeEntities(rawValue, true),
                })
                index = valueEnd + 1
            }
            nodes += 1
            if (nodes > maxNodes) {
                throw new SamlXmlError(
                    'xml_too_large',
                    'XML node limit exceeded'
                )
            }
            const parent = stack[stack.length - 1]?.element ?? null
            const parentNamespaces =
                stack[stack.length - 1]?.namespaces ?? new Map<string, string>()
            const created = createElement({
                name: opening.name,
                attributes: rawAttributes,
                parent,
                parentNamespaces,
            })
            if (parent === null) {
                if (root !== null) {
                    throw new SamlXmlError(
                        'xml_invalid',
                        'multiple root elements are not allowed'
                    )
                }
                root = created.element
            } else {
                appendNode(created.element)
            }
            if (!selfClosing) {
                if (stack.length >= maxDepth) {
                    throw new SamlXmlError(
                        'xml_too_deep',
                        'XML nesting limit exceeded'
                    )
                }
                stack.push({
                    element: created.element,
                    namespaces: created.namespaces,
                })
            } else if (stack.length > maxDepth) {
                throw new SamlXmlError(
                    'xml_too_deep',
                    'XML nesting limit exceeded'
                )
            }
            continue
        }
        // Text node
        const nextTag = source.indexOf('<', index)
        const rawText =
            nextTag < 0 ? source.slice(index) : source.slice(index, nextTag)
        if (stack.length === 0) {
            if (rawText.trim() !== '') {
                throw new SamlXmlError(
                    'xml_invalid',
                    'text found outside the root element'
                )
            }
        } else if (rawText.length > 0) {
            if (rawText.includes(']]>')) {
                throw new SamlXmlError('xml_invalid', 'invalid text sequence')
            }
            nodes += 1
            if (nodes > maxNodes) {
                throw new SamlXmlError(
                    'xml_too_large',
                    'XML node limit exceeded'
                )
            }
            appendNode({
                type: 'text',
                value: decodeEntities(rawText, false),
            })
        }
        if (nextTag < 0) break
        index = nextTag
    }

    if (stack.length > 0) {
        throw new SamlXmlError('xml_invalid', 'unterminated XML element')
    }
    if (root === null) {
        throw new SamlXmlError(
            'xml_invalid',
            'XML document has no root element'
        )
    }
    return root
}

export function childElements(
    element: SamlXmlElement,
    localName?: string,
    namespaceURI?: string
): SamlXmlElement[] {
    return element.children.filter(
        (child): child is SamlXmlElement =>
            child.type === 'element' &&
            (localName === undefined || child.localName === localName) &&
            (namespaceURI === undefined || child.namespaceURI === namespaceURI)
    )
}

export function firstChildElement(
    element: SamlXmlElement,
    localName: string,
    namespaceURI?: string
): SamlXmlElement | null {
    return childElements(element, localName, namespaceURI)[0] ?? null
}

export function descendants(
    element: SamlXmlElement,
    localName?: string,
    namespaceURI?: string
): SamlXmlElement[] {
    const found: SamlXmlElement[] = []
    const visit = (node: SamlXmlElement): void => {
        for (const child of node.children) {
            if (child.type !== 'element') continue
            if (
                (localName === undefined || child.localName === localName) &&
                (namespaceURI === undefined ||
                    child.namespaceURI === namespaceURI)
            ) {
                found.push(child)
            }
            visit(child)
        }
    }
    visit(element)
    return found
}

export function attributeValue(
    element: SamlXmlElement,
    name: string
): string | null {
    const attribute = element.attributes.find(
        (candidate) => candidate.name === name
    )
    return attribute?.value ?? null
}

/** Concatenate direct text children (SAML simple content is not mixed). */
export function textContent(element: SamlXmlElement): string {
    return element.children
        .map((child) => (child.type === 'text' ? child.value : ''))
        .join('')
}

function declaredNamespaces(element: SamlXmlElement): Map<string, string> {
    const namespaces = new Map<string, string>()
    for (const attribute of element.attributes) {
        if (attribute.name === 'xmlns') {
            namespaces.set('', attribute.value)
        } else if (attribute.name.startsWith('xmlns:')) {
            namespaces.set(
                attribute.name.slice('xmlns:'.length),
                attribute.value
            )
        }
    }
    return namespaces
}

function inScopeNamespaces(element: SamlXmlElement): Map<string, string> {
    const chain: SamlXmlElement[] = []
    let current: SamlXmlElement | null = element
    while (current !== null) {
        chain.push(current)
        current = current.parent
    }
    const namespaces = new Map<string, string>()
    for (const elementInChain of chain.reverse()) {
        for (const [prefix, uri] of declaredNamespaces(elementInChain)) {
            namespaces.set(prefix, uri)
        }
    }
    return namespaces
}

function escapeText(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r/g, '&#xD;')
}

function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/"/g, '&quot;')
        .replace(/\t/g, '&#x9;')
        .replace(/\n/g, '&#xA;')
        .replace(/\r/g, '&#xD;')
}

export interface CanonicalizationOptions {
    readonly mode: 'exclusive' | 'inclusive'
    /** InclusiveNamespaces PrefixList from an exc-c14n CanonicalizationMethod/Transform. */
    readonly inclusiveNamespaces?: readonly string[]
    /** Remove this element (and its subtree) from the node set, for enveloped-signature digests. */
    readonly exclude?: SamlXmlElement | null
}

/**
 * Canonical XML (inclusive or exclusive, without comments).
 *
 * Supports the SAML/DSig subset: elements, attributes, namespace declarations, text, `xml:*` attributes and optional
 * exclusive-c14n InclusiveNamespaces. Comments/PIs were refused by the parser; DTDs never reach here.
 */
export function canonicalizeXml(
    element: SamlXmlElement,
    options: CanonicalizationOptions
): string {
    const render = (
        node: SamlXmlElement,
        ancestorScopes: ReadonlyMap<string, string>,
        rendered: ReadonlyMap<string, string>
    ): string => {
        if (options.exclude === node) return ''
        const inScope = new Map(ancestorScopes)
        for (const [prefix, uri] of declaredNamespaces(node)) {
            inScope.set(prefix, uri)
        }

        const declarations = new Map<string, string>()
        if (options.mode === 'inclusive') {
            for (const [prefix, uri] of inScope) {
                declarations.set(prefix, uri)
            }
        } else {
            const usedPrefixes = new Set<string>()
            if (node.prefix === '') {
                usedPrefixes.add('')
            } else {
                usedPrefixes.add(node.prefix)
            }
            for (const attribute of node.attributes) {
                if (isXmlnsAttribute(attribute.name)) continue
                if (attribute.prefix !== '' && attribute.prefix !== 'xml') {
                    usedPrefixes.add(attribute.prefix)
                }
            }
            for (const prefix of options.inclusiveNamespaces ?? []) {
                usedPrefixes.add(prefix === '#default' ? '' : prefix)
            }
            for (const prefix of usedPrefixes) {
                if (prefix === 'xml') continue
                const uri = inScope.get(prefix)
                if (uri !== undefined) declarations.set(prefix, uri)
                else if (prefix === '') declarations.set('', '')
            }
        }

        const renderedNow = new Map(rendered)
        const namespaceParts: string[] = []
        const sortedNamespaces = [...declarations.entries()].sort(([a], [b]) =>
            a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)
        )
        for (const [prefix, uri] of sortedNamespaces) {
            if (renderedNow.get(prefix) === uri) continue
            namespaceParts.push(
                prefix === ''
                    ? ` xmlns="${escapeAttribute(uri)}"`
                    : ` xmlns:${prefix}="${escapeAttribute(uri)}"`
            )
            renderedNow.set(prefix, uri)
        }

        const regularAttributes = node.attributes
            .filter((attribute) => !isXmlnsAttribute(attribute.name))
            .sort((a, b) => {
                if (a.namespaceURI !== b.namespaceURI) {
                    return a.namespaceURI < b.namespaceURI ? -1 : 1
                }
                if (a.localName !== b.localName) {
                    return a.localName < b.localName ? -1 : 1
                }
                return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
            })
        const attributeParts = regularAttributes.map(
            (attribute) =>
                ` ${attribute.name}="${escapeAttribute(attribute.value)}"`
        )

        let content = ''
        for (const child of node.children) {
            if (child.type === 'text') {
                content += escapeText(child.value)
            } else {
                content += render(child, inScope, renderedNow)
            }
        }
        return `<${node.name}${namespaceParts.join('')}${attributeParts.join('')}>${content}</${node.name}>`
    }

    const scope = inScopeNamespaces(element)
    // The element's own declarations are already in `scope`; `render` re-adds them idempotently.
    return render(element, scope, new Map())
}

/** Find the unique element carrying an `ID` attribute with the given value, refusing duplicates. */
export function findElementById(
    root: SamlXmlElement,
    id: string
): SamlXmlElement | null {
    const matches: SamlXmlElement[] = []
    if (attributeValue(root, 'ID') === id) matches.push(root)
    for (const candidate of descendants(root)) {
        if (attributeValue(candidate, 'ID') === id) matches.push(candidate)
    }
    if (matches.length > 1) {
        throw new SamlXmlError(
            'xml_invalid',
            `multiple elements declare ID "${id}"`
        )
    }
    return matches[0] ?? null
}
