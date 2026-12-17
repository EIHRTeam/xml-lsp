import { ContentModel } from './content-model.js'
import type { XmlElement } from './parser.js'
import { schema } from './schema.generated.js'
import type {
  AttributeDeclaration,
  ComplexType,
  ElementDeclaration,
  SimpleType,
} from './schema-model.js'

const models = new Map<string, ContentModel>()
const empty = new ContentModel()
const rootDeclarations = new Map(schema.roots.map((item) => [item.name, item]))
const strictMinimums = new Map([
  ['SimpleRow', 2],
  ['DialogBranches', 1],
  ['DialogBranch', 2],
])
const chapterModes = ['table', 'audio', 'dialog']
const reserved = new Set([
  'message',
  'text',
  'image',
  'branches',
  'branch',
  'divider',
  'chapter',
  'tab',
  'audios',
  'audio',
  'imgIntro',
  'tr',
  'th',
  'td',
  'li',
  'row',
  'cell',
  'table',
  'annotation',
])

export function getSimpleType(name: string): SimpleType {
  if (Object.hasOwn(schema.simpleTypes, name)) return schema.simpleTypes[name]!
  return { base: name === 'xs:token' ? 'token' : 'string' }
}

function contentModel(name: string, draft: boolean): ContentModel {
  const content = schema.complexTypes[name]?.content
  if (!content) return empty
  const min = draft ? undefined : strictMinimums.get(name)
  const key = min ? name + ':complete' : name
  let model = models.get(key)
  if (!model) {
    // In these sequences only the first (and sole) particle changes its minimum.
    model = new ContentModel(
      min && content.kind === 'sequence'
        ? { ...content, children: [{ ...content.children[0]!, min }] }
        : content,
    )
    models.set(key, model)
  }
  return model
}

export function attributeValue(element: XmlElement, name: string): string | undefined {
  return element.attributes.find((attr) => attr.name.name === name && attr.closed)?.decoded
}

export function chapterMode(element: XmlElement): string {
  const active = chapterModes.filter((name) => attributeValue(element, name) === 'true')
  if (active.length > 1 || (active.length && attributeValue(element, 'tabStyle') !== undefined))
    return 'conflict'
  return active[0] ?? 'common'
}

function contentType(element: XmlElement, type: string): string {
  switch (type) {
    case 'Chapter':
      switch (chapterMode(element)) {
        case 'dialog':
          return 'DialogChapter'
        case 'audio':
          return 'AudioChapter'
        case 'table':
          return 'TableChapter'
        case 'common':
          return element.children.some(
            (child) => child.complete && !child.namespace && child.name.name === 'tab',
          )
            ? 'TabbedChapter'
            : 'CommonChapter'
      }
      break
    case 'IntroDescription':
      if (attributeValue(element, 'format') !== 'blocks') return 'InlineContent'
      break
    case 'DialogText':
      if (attributeValue(element, 'format') !== 'blocks') return 'PlainDialogText'
      break
  }
  return type
}

const space: AttributeDeclaration = {
  name: 'xml:space',
  required: false,
  type: 'xs:string',
  documentation: 'Use preserve to keep boundary whitespace and line breaks.',
}
function isEmbeddedVideo(element?: XmlElement): boolean {
  return (
    element?.name.name === 'video' &&
    ['youtube', 'tiktok'].includes(attributeValue(element, 'kind') ?? '')
  )
}

export function attributesFor(
  decl: ElementDeclaration,
  draft: boolean,
  parent?: XmlElement,
): AttributeDeclaration[] {
  const attrs = schema.complexTypes[decl.type]?.attributes ?? []
  if (decl.name === 'cover' && isEmbeddedVideo(parent)) {
    return attrs.map((attr) =>
      attr.name === 'url' ? { ...attr, required: true, type: 'NonEmptyString' } : attr,
    )
  }
  if (!draft && (decl.name === 'message' || decl.name === 'image')) {
    return attrs.map((attr) =>
      attr.name === 'avatar' || attr.name === 'src'
        ? { ...attr, required: true, type: 'NonBlankText' }
        : attr,
    )
  }
  return attrs
}

export interface ElementContext {
  declaration: ElementDeclaration
  type?: ComplexType
  model: ContentModel
  draft: boolean
  preserveInline: boolean
}

// Parsed elements belong to a single immutable document version.
const contexts = new WeakMap<XmlElement, ElementContext | null>()
export function contextFor(element: XmlElement): ElementContext | undefined {
  const cached = contexts.get(element)
  if (cached !== undefined) return cached ?? undefined
  const parent = element.parent && contextFor(element.parent)
  const declaration =
    !element.namespace &&
    (element.parent
      ? parent?.model.members.get(element.name.name)
      : rootDeclarations.get(element.name.name))
  if (!declaration) {
    contexts.set(element, null)
    return
  }
  const draft = parent?.draft ?? attributeValue(element, 'draft') === 'true'
  const name = declaration.name
  const modelName = contentType(element, declaration.type)
  const base = schema.complexTypes[declaration.type]
  const preserveInline =
    name === 'p' ||
    name === 'a' ||
    name === 'title' ||
    (['align', 'h1', 'h2', 'h3'].includes(name) &&
      attributeValue(element, 'xml:space') === 'preserve') ||
    (['b', 'i', 's', 'u', 'color'].includes(name) && !!parent?.preserveInline)
  let type = base
  if (base) {
    let attributes = attributesFor(declaration, draft, element.parent)
    if (['p', 'align', 'h1', 'h2', 'h3', 'content'].includes(name))
      attributes = [...attributes, space]
    if (name === 'color' && !preserveInline) {
      attributes = attributes.map((attr) =>
        attr.name === 'value' ? { ...attr, type: 'ColorValue' } : attr,
      )
    }
    if (isEmbeddedVideo(element)) {
      attributes = attributes.map((attr) =>
        attr.name === 'url' ? { ...attr, type: 'NonEmptyString', required: true } : attr,
      )
    }
    if (name === 'content') type = { ...base, attributes, anyAttribute: false }
    else if (attributes !== base.attributes) type = { ...base, attributes }
  }
  const result = { declaration, type, model: contentModel(modelName, draft), draft, preserveInline }
  contexts.set(element, result)
  return result
}

export function isExtension(parent: ElementContext, child: XmlElement): boolean {
  return (
    parent.model.members.has('extension') &&
    (!!child.namespace ||
      (!parent.model.members.has(child.name.name) && !reserved.has(child.name.name)))
  )
}

export function attributeValues(element: XmlElement, attr: AttributeDeclaration): string[] {
  if (attr.fixed !== undefined) return [attr.fixed]
  if (attr.name === 'xml:space') return ['preserve', 'default']
  if (element.name.name === 'entry' && attr.name === 'type')
    return getSimpleType('EntryType').values ?? []
  if (element.name.name === 'color' && attr.name === 'value')
    return getSimpleType('ColorValue').values ?? []
  if (element.name.name === 'chapter' && chapterModes.includes(attr.name)) return ['true', 'false']
  return getSimpleType(attr.type).values ?? []
}

export function singleton(parent: XmlElement, name: string): boolean {
  return (!parent.parent && name !== 'chapters') || name === 'imgIntro'
}

export function suggestChild(element: XmlElement, name: string, draft: boolean): boolean {
  for (let ancestor: XmlElement | undefined = element; ancestor; ancestor = ancestor.parent) {
    const tag = ancestor.name.name
    if (!draft && tag === 'text' && attributeValue(ancestor, 'format') === 'blocks') {
      return (
        name === 'br' ||
        name === 'emoji' ||
        (ancestor === element && (name === 'p' || name === 'align'))
      )
    }
    if (name === 'pron' && ['i', 'u', 's', 'color'].includes(tag)) return false
    if (tag === 'annotation') break
  }
  return true
}

export function suggestAttribute(element: XmlElement, name: string): boolean {
  if (element.name.name !== 'chapter') return true
  const mode = chapterMode(element)
  if (name === 'tabStyle') return mode === 'common'
  if (chapterModes.includes(name))
    return mode === 'common' && attributeValue(element, 'tabStyle') === undefined
  return true
}
