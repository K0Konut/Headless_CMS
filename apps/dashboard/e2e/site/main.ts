import { isEditMode } from '@dashility/client'

// Comme le ferait un site : en mode édition, il lit ses brouillons par le dashboard et déclare
// ses zones ; la page d'aperçu (`/apercu?dashility-entry=…`) montre une entrée jamais publiée.
const app = document.getElementById('app')!
const esc = (text: unknown) => String(text ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

if (!isEditMode()) {
  app.textContent = 'Hors mode édition'
} else {
  const { startEdit } = await import('@dashility/client/edit')
  const edit = await startEdit({ dashboard: 'http://localhost:5174' })
  if (!edit) throw new Error('Le dashboard ne répond pas')

  const render = async () => {
    const id = new URLSearchParams(location.search).get('dashility-entry')
    if (id) {
      const entry = await edit.content<{ id: string; fields: Record<string, unknown> }>(
        'projets',
        'fr',
        id,
      )
      app.innerHTML = `<article data-dashility-page="${entry.id}" data-dashility-entry="${entry.id}">
        <h1 data-dashility-field="titre">${esc(entry.fields.titre)}</h1></article>`
    } else {
      const list = await edit.content('projets', 'fr')
      app.innerHTML =
        list
          .map(
            (e) => `<article data-dashility-entry="${e.id}">
              <a href="/projets/${esc(e.publishedSlug ?? e.slug)}">
                <h2 data-dashility-field="titre">${esc(e.fields.titre)}</h2>
              </a></article>`,
          )
          .join('') + '<div data-dashility-add="projets"></div>'
    }
  }
  edit.onChange(() => void render())
  await render()
}
