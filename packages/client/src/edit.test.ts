import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type EditSession, startEdit } from './edit'
import { isEditMode } from './index'

const DASHBOARD = 'https://dashility.exemple.fr'
const ENTRY = '00000000-0000-4000-8000-000000000001'
const TYPES = [
  {
    slug: 'projets',
    kind: 'collection',
    entryLabel: 'un projet',
    fields: [
      { key: 'titre', label: 'Titre', type: 'text', required: true, translatable: true },
      { key: 'visuel', label: 'Visuel', type: 'image', required: false, translatable: false },
    ],
  },
]

const frameParent = { postMessage: vi.fn() }
/** Messages envoyés au dashboard, sans l'en-tête commun. */
const sent = () => frameParent.postMessage.mock.calls.map(([m]) => m)
const lastOf = (type: string) =>
  sent()
    .filter((m) => m.type === type)
    .at(-1)

function fromDashboard(data: object, origin = DASHBOARD) {
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { dashility: 1, ...data },
      origin,
      source: frameParent as never,
    }),
  )
}
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

let session: EditSession | null = null

beforeEach(() => {
  frameParent.postMessage.mockClear()
  Object.defineProperty(window, 'parent', { value: frameParent, configurable: true })
  sessionStorage.clear()
  history.replaceState(null, '', '/fr/projets?dashility-edit=1')
  document.body.innerHTML = `
    <article data-dashility-entry="${ENTRY}">
      <a href="/fr/projets/cms"><h2 data-dashility-field="titre">CMS</h2></a>
      <img data-dashility-field="visuel" alt="">
    </article>
    <div data-dashility-add="projets"></div>`
})
afterEach(() => {
  session?.stop()
  session = null
  Object.defineProperty(window, 'parent', { value: window, configurable: true })
})

/** Démarre le mode édition et répond à l'ouverture, puis charge les projets. */
async function start() {
  expect(isEditMode()).toBe(true)
  const started = startEdit({ dashboard: DASHBOARD })
  fromDashboard({ type: 'init', locale: 'fr', types: TYPES })
  session = await started
  const content = session!.content('projets', 'fr')
  const request = lastOf('content').request
  fromDashboard({
    type: 'content',
    request,
    data: [{ id: ENTRY, status: 'draft', fields: { titre: 'CMS' } }],
  })
  expect(await content).toHaveLength(1)
  await frame()
}

describe('mode édition', () => {
  it('ne démarre pas hors du cadre du dashboard', async () => {
    Object.defineProperty(window, 'parent', { value: window, configurable: true })
    expect(isEditMode()).toBe(false)
    expect(await startEdit({ dashboard: DASHBOARD })).toBeNull()
  })

  it('annonce la page, et ignore les messages d’une autre origine', async () => {
    const started = startEdit({ dashboard: DASHBOARD })
    expect(lastOf('ready')).toMatchObject({ dashility: 1, path: '/fr/projets', page: null })
    expect(frameParent.postMessage.mock.calls[0]![1]).toBe(DASHBOARD)
    fromDashboard({ type: 'init', locale: 'fr', types: TYPES }, 'https://pirate.exemple')
    fromDashboard({ type: 'init', locale: 'fr', types: TYPES })
    session = await started
    expect(session).not.toBeNull()
  })

  it('saisit un texte court sur place, sans suivre le lien qui l’entoure', async () => {
    await start()
    const title = document.querySelector<HTMLElement>('[data-dashility-field="titre"]')!
    expect(title.getAttribute('aria-label')).toBe('Modifier : Titre (français)')
    title.click()
    expect(lastOf('begin')).toMatchObject({ entry: ENTRY, path: 'titre' })
    const clone = document.querySelector<HTMLElement>('[data-dashility-clone]')!
    expect(title.hasAttribute('data-dashility-hidden')).toBe(true)
    clone.textContent = 'CMS maison'
    clone.dispatchEvent(new Event('input'))
    expect(lastOf('edit')).toMatchObject({
      entry: ENTRY,
      path: 'titre',
      locale: 'fr',
      value: 'CMS maison',
    })
    clone.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(lastOf('end')).toMatchObject({ entry: ENTRY, path: 'titre' })
    expect(document.querySelector('[data-dashility-clone]')).toBeNull()
    expect(location.pathname).toBe('/fr/projets')
  })

  it('ouvre le panneau pour un autre champ, et signale la case « Ajouter »', async () => {
    await start()
    document.querySelector<HTMLElement>('[data-dashility-field="visuel"]')!.click()
    expect(lastOf('open')).toMatchObject({ entry: ENTRY, path: 'visuel' })
    const add = document.querySelector<HTMLElement>('[data-dashility-add]')!
    expect(add.getAttribute('aria-label')).toBe('Ajouter un projet')
    add.click()
    expect(lastOf('add')).toMatchObject({ contentType: 'projets' })
  })

  it('transmet les changements, la langue et marque les champs fautifs', async () => {
    const onLocale = vi.fn()
    const started = startEdit({ dashboard: DASHBOARD, onLocale })
    fromDashboard({ type: 'init', locale: 'fr', types: TYPES })
    session = await started
    const changed = vi.fn()
    session!.onChange(changed)
    fromDashboard({ type: 'changed', contentType: 'projets', entry: ENTRY })
    expect(changed).toHaveBeenCalledWith('projets', ENTRY)
    fromDashboard({ type: 'locale', locale: 'en' })
    expect(onLocale).toHaveBeenCalledWith('en')
    fromDashboard({ type: 'errors', entry: ENTRY, paths: ['titre'] })
    expect(
      document
        .querySelector('[data-dashility-field="titre"]')!
        .hasAttribute('data-dashility-error'),
    ).toBe(true)
  })
})
