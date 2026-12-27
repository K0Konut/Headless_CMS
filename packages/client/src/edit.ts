import { Editor, type JSONContent } from '@tiptap/core'
import { richtextExtensions } from '@dashility/shared/richtext'

/**
 * Mode édition (V5, architecture « V5 : édition visuelle ») : chargé par le site, seulement
 * quand `isEditMode()` est vrai, dans le cadre du dashboard. Il lit les brouillons par le
 * dashboard, rend modifiables les zones que le site déclare, et renvoie les saisies. Le site ne
 * parle jamais à l'API : le dashboard enregistre avec la session du membre.
 *
 * Attributs posés par le site, en mode édition seulement :
 * - `data-dashility-entry="<id>"` : conteneur d'une entrée ;
 * - `data-dashility-field="<chemin>"` : élément qui affiche un champ (`titre`, `etapes.0.nom`) ;
 * - `data-dashility-add="<type>"` : élément vide où apparaît la case « Ajouter » ;
 * - `data-dashility-page="<id>"` : racine d'une page consacrée à une entrée.
 */

type Locale = 'fr' | 'en'

/** Forme d'un champ reçue du dashboard (recopiée de `Field`, packages/shared, sans Zod). */
interface EditField {
  key: string
  label: string
  type: string
  required?: boolean
  translatable?: boolean
  fields?: EditField[]
}
interface EditType {
  slug: string
  kind: 'collection' | 'single'
  entryLabel: string | null
  fields: EditField[]
}

/** Une entrée telle que le dashboard la renvoie (`GET …/visual/:type`). */
export interface EditEntry {
  id: string
  slug: string | null
  publishedSlug: string | null
  status: 'draft' | 'published' | 'modified'
  scheduledAt: string | null
  enComplete: boolean
  publishedAt: string | null
  fields: Record<string, unknown>
}

export interface EditOptions {
  /** Adresse du dashboard : seuls ses messages sont acceptés. */
  dashboard: string
  /** Bascule FR / EN du dashboard : ouvrir l'équivalent de la page dans cette langue. */
  onLocale?: (locale: Locale) => void
  /** Ouvrir une page du site (une nouvelle entrée) ; par défaut, `location.assign`. */
  navigate?: (path: string) => void
}

export interface EditSession {
  /** Brouillons d'un type : une liste pour une collection, un objet pour une page unique ou
   *  avec `entry`. */
  content<T = EditEntry[]>(type: string, locale: Locale, entry?: string): Promise<T>
  /** Une entrée a changé dans le dashboard : le site relit ses données et re-rend. */
  onChange(callback: (type: string, entry: string) => void): () => void
  stop(): void
}

const EDIT = 'dashility-edit'
const ATTR = {
  entry: 'data-dashility-entry',
  field: 'data-dashility-field',
  add: 'data-dashility-add',
  page: 'data-dashility-page',
}
const STATUS = { draft: 'Brouillon', modified: 'Modifications non publiées', published: '' }
// Couleurs de statut et accent de la DA du dashboard (03-direction-artistique.md).
const ACCENT = '#1f3a8a'
const BADGE = { draft: '#52525b', modified: '#b45309' }

/** Le champ d'un chemin, comme `fieldAt` (packages/shared). */
function fieldAt(fields: EditField[], path: string): EditField | null {
  const [key, index, sub, ...rest] = path.split('.')
  const field = fields.find((f) => f.key === key)
  if (!field || index === undefined) return field ?? null
  if (field.type !== 'group' || !/^\d+$/.test(index) || !sub || rest.length) return null
  return field.fields?.find((f) => f.key === sub) ?? null
}

/** Feuille de base de Tiptap (`@tiptap/core`, src/style.ts), recopiée : elle n'est pas exportée, et
 *  Tiptap l'insérerait en balise <style> (`injectCSS`), refusée par une CSP stricte. */
const TIPTAP_CSS = `.ProseMirror{position:relative;word-wrap:break-word;white-space:pre-wrap;
  white-space:break-spaces;font-variant-ligatures:none;font-feature-settings:"liga" 0}
.ProseMirror [contenteditable="false"]{white-space:normal}
.ProseMirror [contenteditable="false"] [contenteditable="true"]{white-space:pre-wrap}
.ProseMirror pre{white-space:pre-wrap}
img.ProseMirror-separator{display:inline!important;border:none!important;margin:0!important;
  width:0!important;height:0!important}
.ProseMirror-gapcursor{display:none;pointer-events:none;position:absolute;margin:0}
.ProseMirror-gapcursor:after{content:"";display:block;position:absolute;top:-2px;width:20px;
  border-top:1px solid black;animation:ProseMirror-cursor-blink 1.1s steps(2,start) infinite}
@keyframes ProseMirror-cursor-blink{to{visibility:hidden}}
.ProseMirror-hideselection *::selection{background:transparent}
.ProseMirror-hideselection *{caret-color:transparent}
.ProseMirror-focused .ProseMirror-gapcursor{display:block}`

/** Applique une feuille de style à la page ou au calque ; renvoie de quoi la retirer. Une feuille
 *  construite (`adoptedStyleSheets`) passe une CSP stricte (`style-src 'self'`) ; un navigateur qui
 *  ne les connaît pas (Safari avant 16.4) reçoit une balise <style>, comme en 0.3.0. */
function adopt(root: Document | ShadowRoot, css: string): () => void {
  if ('adoptedStyleSheets' in Document.prototype && 'replaceSync' in CSSStyleSheet.prototype) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    return () => (root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet))
  }
  const style = document.createElement('style')
  style.textContent = css
  ;(root instanceof Document ? root.head : root).append(style)
  return () => style.remove()
}

/** Comme `isEditMode` (index.ts), recopié pour que les deux entrées ne partagent aucun code. */
const inFrame = () => {
  if (window.parent === window) return false
  try {
    if (new URLSearchParams(location.search).get(EDIT) === '1') sessionStorage.setItem(EDIT, '1')
    return sessionStorage.getItem(EDIT) === '1'
  } catch {
    return false
  }
}

/**
 * Démarre le mode édition. Renvoie null hors du cadre du dashboard, ou si le dashboard ne
 * répond pas dans les 10 s.
 */
export function startEdit(options: EditOptions): Promise<EditSession | null> {
  if (typeof window === 'undefined' || !inFrame()) return Promise.resolve(null)
  const origin = new URL(options.dashboard).origin
  const post = (message: object) => parent.postMessage({ dashility: 1, ...message }, origin)

  let types: EditType[] = []
  let locale: Locale = 'fr'
  /** Entrée → type et statut, appris des réponses de `content`. */
  const known = new Map<string, { type: string; status: EditEntry['status']; scheduled: boolean }>()
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const listeners = new Set<(type: string, entry: string) => void>()
  let nextRequest = 0
  let editing: {
    zone: HTMLElement
    clone: HTMLElement
    entry: string
    path: string
    editor?: Editor
  } | null = null
  let ready: (session: EditSession | null) => void

  // ── Calque : contours, pastilles et badges, en Shadow DOM (ni le CSS du site ni le nôtre ne
  // débordent) ; styles des zones dans la page, qui doivent toucher les éléments du site. Les deux
  // passent par des feuilles construites (`adoptedStyleSheets`) : un site qui refuse les balises
  // <style> par sa CSP (`style-src 'self'`, le portfolio) les applique quand même. ──────────────

  const host = document.createElement('dashility-edit')
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646'
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = `<div class="outline"></div><div class="pill" role="group"></div><div class="bar" role="toolbar" aria-label="Mise en forme"></div><div class="badges"></div>`
  const removeLayerCss = adopt(
    shadow,
    `
    *{box-sizing:border-box;font:500 12px/1.4 system-ui,sans-serif}
    .outline{position:fixed;border:2px solid ${ACCENT};border-radius:4px;display:none}
    .pill{position:fixed;display:none;gap:4px;align-items:center;pointer-events:auto;
      background:${ACCENT};color:#fff;border-radius:4px;padding:2px 6px;white-space:nowrap}
    .pill button,.bar button{all:unset;cursor:pointer;padding:1px 5px;border-radius:3px;
      background:rgba(255,255,255,.18)}
    .pill button:focus-visible,.bar button:focus-visible{outline:2px solid #fff}
    .badge{position:fixed;color:#fff;border-radius:999px;padding:1px 8px;font-size:11px}
    .bar{position:fixed;display:none;gap:2px;pointer-events:auto;background:#18181b;color:#fff;
      border-radius:6px;padding:3px}
    @media (prefers-reduced-motion:no-preference){.outline,.pill{transition:opacity .1s}}`,
  )
  const outline = shadow.querySelector<HTMLElement>('.outline')!
  const pill = shadow.querySelector<HTMLElement>('.pill')!
  const bar = shadow.querySelector<HTMLElement>('.bar')!
  const badges = shadow.querySelector<HTMLElement>('.badges')!

  const pageCss = `
    [${ATTR.field}]{cursor:text;outline-offset:2px}
    [${ATTR.field}]:focus-visible{outline:2px solid ${ACCENT}}
    [data-dashility-empty]{min-height:1em;min-width:4em}
    [data-dashility-empty]::before{content:attr(data-dashility-placeholder);opacity:.45}
    [data-dashility-error]{outline:2px solid #b91c1c!important}
    [data-dashility-unknown]{outline:1px dashed #a1a1aa;cursor:not-allowed}
    [data-dashility-hidden]{display:none!important}
    [${ATTR.add}]{display:grid;place-items:center;min-height:8rem;cursor:pointer;
      border:2px dashed ${ACCENT};border-radius:8px;color:${ACCENT};font-weight:600}
    [${ATTR.add}]::before{content:attr(data-dashility-label)}
    [data-dashility-clone]{outline:2px solid ${ACCENT};outline-offset:2px;cursor:text}
    [data-dashility-clone] .ProseMirror{outline:none}
    ${TIPTAP_CSS}`
  let removePageCss = () => {}

  // ── Zones ────────────────────────────────────────────────────────────────────────────────

  const typeOf = (entry: string) => types.find((t) => t.slug === known.get(entry)?.type)
  const zoneInfo = (zone: HTMLElement) => {
    const entry = zone.closest<HTMLElement>(`[${ATTR.entry}]`)?.getAttribute(ATTR.entry) ?? ''
    const path = zone.getAttribute(ATTR.field) ?? ''
    const field = fieldAt(typeOf(entry)?.fields ?? [], path)
    return { entry, path, field }
  }
  const LANG = { fr: 'français', en: 'anglais' }
  const describe = (field: EditField) =>
    field.translatable && field.type !== 'group' ? `${field.label} (${LANG[locale]})` : field.label

  /** Prépare les zones et les cases « Ajouter » de la page : libellés, clavier, emplacements. */
  function decorate() {
    for (const zone of document.querySelectorAll<HTMLElement>(`[${ATTR.field}]`)) {
      if (zone.hasAttribute('data-dashility-clone')) continue
      const { field } = zoneInfo(zone)
      zone.toggleAttribute('data-dashility-unknown', !field)
      if (!field) {
        zone.removeAttribute('tabindex')
        continue
      }
      zone.tabIndex = 0
      zone.setAttribute('aria-label', `Modifier : ${describe(field)}`)
      const empty = !zone.textContent?.trim() && !zone.querySelector('img,picture,video')
      zone.toggleAttribute('data-dashility-empty', empty)
      zone.setAttribute('data-dashility-placeholder', field.label + (field.required ? ' *' : ''))
    }
    for (const add of document.querySelectorAll<HTMLElement>(`[${ATTR.add}]`)) {
      const type = types.find((t) => t.slug === add.getAttribute(ATTR.add))
      const label = `+ Ajouter ${type?.entryLabel ?? 'une entrée'}`
      add.setAttribute('role', 'button')
      add.tabIndex = 0
      add.setAttribute('aria-label', label.slice(2))
      add.setAttribute('data-dashility-label', label)
    }
    drawBadges()
  }

  /** Un badge de statut dans le coin de chaque entrée qui n'est pas en ligne telle quelle. */
  function drawBadges() {
    badges.replaceChildren()
    for (const box of document.querySelectorAll<HTMLElement>(`[${ATTR.entry}]`)) {
      const status = known.get(box.getAttribute(ATTR.entry)!)?.status
      if (!status || status === 'published') continue
      const rect = box.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > innerHeight) continue
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = STATUS[status]
      badge.style.cssText = `top:${Math.max(rect.top + 4, 4)}px;left:${rect.left + 4}px;background:${BADGE[status]}`
      badges.append(badge)
    }
  }

  let hovered: HTMLElement | null = null
  function place(zone: HTMLElement | null) {
    hovered = zone
    const show = zone && !editing
    outline.style.display = pill.style.display = show ? '' : 'none'
    if (!show) return
    const { entry, path, field } = zoneInfo(zone)
    const rect = zone.getBoundingClientRect()
    Object.assign(outline.style, {
      top: `${rect.top - 3}px`,
      left: `${rect.left - 3}px`,
      width: `${rect.width + 6}px`,
      height: `${rect.height + 6}px`,
    })
    pill.style.display = 'flex'
    pill.style.top = `${Math.max(rect.top - 24, 0)}px`
    pill.style.left = `${rect.left}px`
    pill.replaceChildren(field ? field.label : `Champ inconnu : ${path}`)
    if (!field) return
    if (!field.translatable && field.type !== 'group') pill.append(' · FR et EN')
    const button = (text: string, action: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = text
      b.addEventListener('click', action)
      pill.append(b)
    }
    const link = zone.closest('a')
    if (link) button('Suivre le lien', () => follow(link))
    button('Champs', () => post({ type: 'open', entry, path: '' }))
  }
  const reposition = () => {
    place(hovered?.isConnected ? hovered : null)
    drawBadges()
    if (editing) placeBar()
  }

  function follow(link: HTMLAnchorElement) {
    const url = new URL(link.href, location.href)
    if (url.origin !== location.origin) open(url.href, '_blank', 'noopener')
    else location.assign(url.href)
  }

  // ── Saisie sur place : une copie de la zone, du même élément et des mêmes classes, remplace
  // l'original le temps de la saisie. Le site ne voit jamais ses éléments modifiés : il les
  // re-rend avec la valeur enregistrée (`changed`). ──────────────────────────────────────────

  function activate(zone: HTMLElement) {
    const { entry, path, field } = zoneInfo(zone)
    if (!field || editing) return
    // Autre champ, ou entrée programmée (en lecture seule) : le panneau du dashboard.
    if ((field.type !== 'text' && field.type !== 'richtext') || known.get(entry)?.scheduled) {
      post({ type: 'open', entry, path })
      return
    }
    const clone = zone.cloneNode(false) as HTMLElement
    for (const name of [ATTR.field, 'tabindex', 'aria-label', 'data-dashility-empty']) {
      clone.removeAttribute(name)
    }
    clone.setAttribute('data-dashility-clone', '')
    zone.after(clone)
    zone.setAttribute('data-dashility-hidden', '')
    editing = { zone, clone, entry, path }
    place(null)
    post({ type: 'begin', entry, path })
    if (field.type === 'text') {
      clone.textContent = zone.textContent ?? ''
      clone.contentEditable = 'plaintext-only'
      clone.setAttribute('role', 'textbox')
      clone.setAttribute('aria-label', describe(field))
      clone.addEventListener('input', () =>
        post({ type: 'edit', entry, path, locale, value: clone.textContent ?? '' }),
      )
      clone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          finish()
        }
      })
      clone.addEventListener('blur', finish)
      clone.focus()
      getSelection()?.selectAllChildren(clone)
    }
    // Texte riche : le document arrive par `value`, en réponse à `begin`.
  }

  function mountEditor(value: unknown) {
    if (!editing || editing.editor) return
    const { clone, entry, path } = editing
    const field = zoneInfo(editing.zone).field!
    const editor = new Editor({
      element: clone,
      extensions: richtextExtensions,
      // Sa feuille de base serait une balise <style>, refusée par une CSP stricte : elle est
      // recopiée dans `pageCss` (TIPTAP_CSS).
      injectCSS: false,
      content: (value as JSONContent | null) ?? '',
      editorProps: {
        attributes: { 'aria-label': describe(field), role: 'textbox', 'aria-multiline': 'true' },
      },
      onUpdate: () => post({ type: 'edit', entry, path, locale, value: editor.getJSON() }),
      onBlur: () => setTimeout(() => !prompting && !editor.isFocused && finish()),
    })
    editing.editor = editor
    clone.addEventListener('keydown', (e) => e.key === 'Escape' && finish())
    editor.commands.focus('end')
    buildBar(editor)
    placeBar()
  }

  let prompting = false
  function buildBar(editor: Editor) {
    const actions: [string, string, () => void][] = [
      ['G', 'Gras', () => editor.chain().focus().toggleBold().run()],
      ['I', 'Italique', () => editor.chain().focus().toggleItalic().run()],
      [
        'Lien',
        'Lien',
        () => {
          prompting = true
          const href = prompt(
            'Adresse du lien (vide pour le retirer)',
            editor.getAttributes('link').href ?? '',
          )
          prompting = false
          const chain = editor.chain().focus().extendMarkRange('link')
          if (href === null) chain.run()
          else if (href.trim()) chain.setLink({ href: href.trim() }).run()
          else chain.unsetLink().run()
        },
      ],
      ['•', 'Liste à puces', () => editor.chain().focus().toggleBulletList().run()],
      ['1.', 'Liste numérotée', () => editor.chain().focus().toggleOrderedList().run()],
      ['H2', 'Intertitre', () => editor.chain().focus().toggleHeading({ level: 2 }).run()],
      ['H3', 'Sous-intertitre', () => editor.chain().focus().toggleHeading({ level: 3 }).run()],
      ['✦', 'Mise en avant', () => editor.chain().focus().toggleHighlight().run()],
    ]
    bar.replaceChildren(
      ...actions.map(([text, label, run]) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = text
        b.setAttribute('aria-label', label)
        // Le focus reste dans l'éditeur : un clic sur la barre ne termine pas la saisie.
        b.addEventListener('mousedown', (e) => e.preventDefault())
        b.addEventListener('click', run)
        return b
      }),
    )
    bar.style.display = 'flex'
  }
  function placeBar() {
    if (!editing?.editor) return
    const rect = editing.clone.getBoundingClientRect()
    bar.style.top = `${Math.max(rect.top - 34, 0)}px`
    bar.style.left = `${rect.left}px`
  }

  function finish() {
    if (!editing) return
    const { zone, clone, entry, path, editor } = editing
    editing = null
    editor?.destroy()
    bar.style.display = 'none'
    clone.remove()
    zone.removeAttribute('data-dashility-hidden')
    post({ type: 'end', entry, path })
    zone.focus({ preventScroll: true })
  }

  // ── Évènements de la page ─────────────────────────────────────────────────────────────────

  const zoneOf = (target: EventTarget | null) =>
    (target as Element | null)?.closest?.<HTMLElement>(`[${ATTR.field}]`) ?? null

  function onClick(e: MouseEvent) {
    const target = e.target as Element
    if (target.closest?.('[data-dashility-clone]')) {
      // Dans une saisie : un clic place le curseur, il ne suit pas le lien qui l'entoure.
      if (target.closest('a')) e.preventDefault()
      return
    }
    const add = target.closest?.<HTMLElement>(`[${ATTR.add}]`)
    if (add) {
      e.preventDefault()
      post({ type: 'add', contentType: add.getAttribute(ATTR.add) })
      return
    }
    const zone = zoneOf(target)
    if (zone) {
      e.preventDefault()
      e.stopPropagation()
      activate(zone)
      return
    }
    const link = target.closest?.('a')
    if (link && new URL(link.href, location.href).origin !== location.origin) {
      e.preventDefault()
      open(link.href, '_blank', 'noopener')
    }
  }
  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const target = e.target as HTMLElement
    if (target.hasAttribute?.(ATTR.add)) {
      e.preventDefault()
      post({ type: 'add', contentType: target.getAttribute(ATTR.add) })
    } else if (target.hasAttribute?.(ATTR.field)) {
      e.preventDefault()
      activate(target)
    }
  }
  const onOver = (e: MouseEvent) => {
    // Sur la pastille (dans le calque) : la zone survolée reste celle d'avant.
    if (e.target === host) return
    const zone = zoneOf(e.target)
    if (zone !== hovered) place(zone)
  }

  /** Dit au dashboard quelle page est ouverte, à chaque changement d'adresse ou d'entrée de
   *  page (une navigation d'un site monopage change toujours le DOM). */
  let last = ''
  function announce() {
    const page = document.querySelector(`[${ATTR.page}]`)?.getAttribute(ATTR.page) ?? null
    const lang: Locale = document.documentElement.lang.startsWith('en') ? 'en' : 'fr'
    // L'adresse avec ses paramètres (la page d'aperçu a `dashility-entry`), sans celui du mode.
    const url = new URL(location.href)
    url.searchParams.delete(EDIT)
    const path = url.pathname + url.search
    const key = `${path}|${page}|${lang}`
    if (key === last) return
    last = key
    post({ type: 'ready', path, locale: lang, page })
  }

  let frame = 0
  const observer = new MutationObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      decorate()
      announce()
      if (editing && !editing.clone.isConnected) {
        // Le site a re-rendu sous la saisie (navigation) : elle s'arrête.
        editing.editor?.destroy()
        editing = null
        bar.style.display = 'none'
      }
    })
  })

  // ── Messages du dashboard ──────────────────────────────────────────────────────────────────

  function zoneFor(entry: string, path: string) {
    const parts = path.split('.')
    while (parts.length) {
      const zone = document.querySelector<HTMLElement>(
        `[${ATTR.entry}="${CSS.escape(entry)}"] [${ATTR.field}="${CSS.escape(parts.join('.'))}"]`,
      )
      if (zone) return zone
      parts.pop()
    }
    return null
  }

  function onMessage(e: MessageEvent) {
    if (e.source !== parent || e.origin !== origin) return
    const m = e.data as { dashility?: number; type?: string } & Record<string, unknown>
    if (m?.dashility !== 1) return
    switch (m.type) {
      case 'init':
        types = m.types as EditType[]
        locale = m.locale as Locale
        decorate()
        ready(session)
        break
      case 'content': {
        const request = pending.get(m.request as number)
        pending.delete(m.request as number)
        if (m.error) request?.reject(new Error(String(m.error)))
        else request?.resolve(m.data)
        break
      }
      case 'changed':
        for (const listener of listeners) listener(m.contentType as string, m.entry as string)
        break
      case 'value':
        if (
          editing &&
          editing.entry === m.entry &&
          editing.path === m.path &&
          zoneInfo(editing.zone).field?.type === 'richtext'
        ) {
          mountEditor(m.value)
        }
        break
      case 'locale':
        // Sans `onLocale`, la page reste dans sa langue : la saisie aussi, pour ne pas écrire un
        // texte français dans la valeur anglaise.
        if (options.onLocale) {
          locale = m.locale as Locale
          options.onLocale(locale)
        }
        break
      case 'navigate':
        ;(options.navigate ?? location.assign.bind(location))(m.path as string)
        break
      case 'focus': {
        const zone = zoneFor(m.entry as string, m.path as string)
        zone?.scrollIntoView({ block: 'center' })
        zone?.focus({ preventScroll: true })
        break
      }
      case 'errors':
        for (const zone of document.querySelectorAll(`[data-dashility-error]`)) {
          zone.removeAttribute('data-dashility-error')
        }
        for (const path of m.paths as string[]) {
          zoneFor(m.entry as string, path)?.setAttribute('data-dashility-error', '')
        }
        break
    }
  }

  const session: EditSession = {
    content<T>(type: string, lang: Locale, entry?: string) {
      const request = nextRequest++
      post({ type: 'content', request, contentType: type, locale: lang, ...(entry && { entry }) })
      return new Promise<T>((resolve, reject) => {
        pending.set(request, {
          resolve: (data) => {
            for (const e of Array.isArray(data) ? data : [data]) {
              if (e && typeof e === 'object' && 'id' in e) {
                known.set(e.id as string, {
                  type,
                  status: (e as EditEntry).status,
                  scheduled: !!(e as EditEntry).scheduledAt,
                })
              }
            }
            resolve(data as T)
            requestAnimationFrame(decorate)
          },
          reject,
        })
      })
    },
    onChange(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    stop() {
      observer.disconnect()
      removeEventListener('message', onMessage)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKeydown, true)
      document.removeEventListener('mouseover', onOver)
      removeEventListener('scroll', reposition, true)
      removeEventListener('resize', reposition)
      editing?.editor?.destroy()
      host.remove()
      removeLayerCss()
      removePageCss()
    },
  }

  addEventListener('message', onMessage)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKeydown, true)
  document.addEventListener('mouseover', onOver)
  addEventListener('scroll', reposition, { capture: true, passive: true })
  addEventListener('resize', reposition)
  document.documentElement.append(host)
  removePageCss = adopt(document, pageCss)
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })

  return new Promise<EditSession | null>((resolve) => {
    const timeout = setTimeout(() => {
      session.stop()
      resolve(null)
    }, 10_000)
    ready = (s) => {
      clearTimeout(timeout)
      resolve(s)
    }
    announce()
  })
}
