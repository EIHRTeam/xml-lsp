import { DOMParser } from '@xmldom/xmldom'
import { MAX_TABLE_POSITIONS, parseXmlWithWarnings, XmlWikiConversionError } from '@eihrteam/xml'
import { DiagnosticSeverity } from 'vscode-languageserver-types'
import {
  attributeValue,
  chapterMode,
  contextFor,
  getSimpleType,
  isExtension,
  singleton,
  type ElementContext,
} from './schema-context.js'
import {
  decodeXml,
  hasText,
  maximumIssues,
  type Issue,
  type Span,
  type XmlElement,
  type XmlTree,
} from './parser.js'
import { schema } from './schema.generated.js'
import type { SimpleType } from './schema-model.js'

function normalized(value: string, type: SimpleType): string {
  return type.base === 'token' ? value.replace(/[\t\n\r ]+/g, ' ').replace(/^ | $/g, '') : value
}
function checkValue(value: string, type: SimpleType): boolean {
  return (
    (type.values === undefined || type.values.includes(value)) &&
    (type.minLength === undefined || Array.from(value).length >= type.minLength)
  )
}

function compareSchema(tree: XmlTree, text: string, issues: Issue[], information: Issue[]): void {
  const push = (code: string, span: Span, message: string) => {
    if (issues.length < maximumIssues) issues.push({ source: 'schema', code, span, message })
  }
  function visit(element: XmlElement, context: ElementContext): void {
    if (issues.length >= maximumIssues) return
    const { type, model, declaration: decl } = context
    // The converter validates the extension wrapper. Its payload has its own vocabulary.
    if (decl.type === 'xs:anyType') return
    if (decl.type === 'Chapter' && chapterMode(element) === 'conflict') {
      push('chapter-mode-conflict', element.name, 'Chapter modes cannot be combined.')
      return
    }
    const attrDeclarations = new Map(type?.attributes.map((attr) => [attr.name, attr]))
    const seen = new Set<string>()
    for (const attr of element.attributes) {
      const name = attr.name.name
      seen.add(name)
      const decl = attrDeclarations.get(name)
      if (!decl) {
        if (!type?.anyAttribute && name !== 'xmlns' && !name.startsWith('xmlns:')) {
          push(
            'unknown-attribute',
            attr.name,
            `Attribute “${name}” is unsupported on <${element.name.name}>.`,
          )
        }
      } else if (attr.closed && attr.decoded !== undefined) {
        const simple = getSimpleType(decl.type)
        const value = normalized(attr.decoded, simple)
        if (
          !checkValue(value, simple) ||
          (decl.fixed !== undefined && value !== normalized(decl.fixed, simple))
        ) {
          const values = decl.fixed === undefined ? (simple.values ?? []) : [decl.fixed]
          push(
            'invalid-attribute-value',
            attr.value ?? attr.name,
            values.length
              ? `Expected one of: ${values.map((value) => JSON.stringify(value)).join(', ')}.`
              : `Attribute “${name}” must contain text.`,
          )
        }
      }
    }
    if (element.complete)
      for (const attr of attrDeclarations.values()) {
        if (attr.required && !seen.has(attr.name))
          push('required-attribute', element.name, `Missing required attribute “${attr.name}”.`)
      }

    const singletons = new Set<string>()
    let state = model.start
    let invalidChildren = false
    for (const child of element.children) {
      if (issues.length >= maximumIssues) break
      const name = child.name.name
      if (!name || !child.complete) {
        invalidChildren = true
        continue
      }
      if (isExtension(context, child)) {
        if (information.length < maximumIssues)
          information.push({
            source: 'semantic',
            code: 'extension-block',
            severity: DiagnosticSeverity.Information,
            span: child.name,
            message: `<${name}> is preserved as an XML extension block.`,
          })
        continue
      }
      const member = contextFor(child)
      if (!member) {
        push(
          'unexpected-element',
          child.name,
          `<${name}> is unsupported inside <${element.name.name}>.`,
        )
        invalidChildren = true
        continue
      }
      if (singleton(element, name)) {
        if (singletons.has(name))
          push('child-order-or-occurrence', child.name, `Duplicate <${name}>.`)
        singletons.add(name)
      }
      const next = model.advance(state, name)
      if (next.length) state = next
      else {
        if (!invalidChildren)
          push(
            'child-order-or-occurrence',
            child.name,
            `<${name}> cannot occur here inside <${element.name.name}>.`,
          )
        invalidChildren = true
      }
      visit(child, member)
    }
    if (
      !invalidChildren &&
      (element.selfClosing || element.close?.complete) &&
      !model.accepts(state)
    ) {
      const required = model
        .candidates(state)
        .map((child) => `<${child.name}>`)
        .join(', ')
      push(
        'missing-child',
        element.close?.name ?? element.name,
        `Incomplete content for <${element.name.name}>. Expected ${required}.`,
      )
    }
    const contentText = element.content.flatMap((item) => {
      const chunk = text.slice(item.span.from, item.span.to)
      switch (item.kind) {
        case 'Text':
          return [{ span: item.span, value: chunk }]
        case 'Cdata':
          return [{ span: item.span, value: chunk.slice(9, -3) }]
        case 'EntityReference':
        case 'CharacterReference':
          return [{ span: item.span, value: decodeXml(chunk) }]
        default:
          return []
      }
    })
    if (type && !type.mixed && !type.text) {
      const bad = contentText.find((item) => hasText(item.value))
      if (bad)
        push('unexpected-text', bad.span, `Text is unsupported inside <${element.name.name}>.`)
    } else if ((!type || type.text) && (element.selfClosing || element.close?.complete)) {
      const simple = getSimpleType(type?.text ?? decl.type)
      if (simple.values || simple.minLength) {
        const value = normalized(contentText.map((item) => item.value).join(''), simple)
        if (!checkValue(value, simple))
          push(
            'invalid-element-value',
            element.name,
            `Invalid value for <${element.name.name}> (${type?.text ?? decl.type}).`,
          )
      }
    }
  }

  for (const root of tree.roots) {
    const name = root.name.name
    const decl = contextFor(root)
    if (decl) visit(root, decl)
    else if (root.complete && name)
      push(
        'unexpected-root',
        root.name,
        `Expected the unqualified root <${schema.roots[0]?.name}>.`,
      )
  }
}

function tableLimit(elements: readonly XmlElement[]): Span | undefined {
  let totalCells = 0
  for (const element of elements) {
    if (!['td', 'th'].includes(element.name.name) || !contextFor(element)) continue
    const count = (name: string) => Number(attributeValue(element, name) || '1')
    const row = count('rowspan')
    const column = count('colspan')
    const start = count('col')
    const rows = element.parent!.parent!.children.length
    if ((start - 1 + column) * rows > MAX_TABLE_POSITIONS) return element.name
    if (row > 10_000 || column > 10_000 || start > 10_000) return element.name
    totalCells += (row > 0 ? row : 1) * (column > 0 ? column : 1)
    if (totalCells > 250_000) return element.name
  }
}

function strictWellFormed(text: string): boolean {
  try {
    new DOMParser({
      onError() {
        throw new Error('Malformed XML')
      },
    }).parseFromString(text, 'application/xml')
    return true
  } catch {
    return false
  }
}

export function validate(text: string, tree: XmlTree, elements: () => XmlElement[]): Issue[] {
  const issues = [...tree.issues]
  const anchor = tree.roots[0]?.name ?? { from: 0, to: 0 }
  if (tree.limited || issues.some((item) => item.code === 'doctype-disabled')) return issues
  const syntaxClean = issues.length === 0
  if (syntaxClean && !strictWellFormed(text)) {
    issues.push({
      source: 'syntax',
      code: 'strict-xml',
      span: anchor,
      message: 'The document fails strict XML parsing.',
    })
  }
  const information: Issue[] = []
  compareSchema(tree, text, issues, information)
  const diagnostics = () => issues.concat(information.slice(0, maximumIssues - issues.length))
  if (issues.length || !tree.roots.length) return diagnostics()
  const limit = tableLimit(elements())
  if (limit) {
    issues.push({
      source: 'semantic',
      code: 'table-resource-limit',
      span: limit,
      severity: DiagnosticSeverity.Warning,
      message:
        'Skipped conversion validation because the expanded table exceeds the analysis budget.',
    })
    return diagnostics()
  }
  try {
    const [, warnings] = parseXmlWithWarnings(text)
    for (const message of warnings.slice(0, maximumIssues))
      issues.push({
        source: 'semantic',
        code: 'converter-warning',
        message,
        span: anchor,
        severity: DiagnosticSeverity.Warning,
      })
  } catch (error) {
    if (!(error instanceof XmlWikiConversionError)) throw error
    issues.push({
      source: 'semantic',
      code: 'conversion-error',
      message: error.message,
      span: anchor,
    })
  }
  return diagnostics()
}
