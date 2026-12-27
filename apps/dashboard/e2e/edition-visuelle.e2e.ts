import { expect, test } from '@playwright/test'
import { adminApi } from './fixtures'

// Faux site servi par Vite sur sa propre origine (playwright.config.ts) : il charge le mode
// édition du paquet client, comme le portfolio.
const SITE = 'http://localhost:5175'

test('modifier un titre sur la page, puis ajouter un projet depuis la grille', async ({
  browser,
  page,
}) => {
  const admin = await adminApi(browser)
  await admin.call('post', '/spaces', {
    name: 'Atelier visuel',
    slug: 'atelier-visuel',
    siteUrl: SITE,
  })
  await admin.call('post', '/spaces/atelier-visuel/types', {
    slug: 'projets',
    kind: 'collection',
    name: 'Projets',
    entryLabel: 'un projet',
    fields: [{ key: 'titre', label: 'Titre', type: 'text', required: true, translatable: true }],
  })
  const entry = await admin.call('post', '/spaces/atelier-visuel/types/projets/entries')
  await admin.call('patch', `/spaces/atelier-visuel/types/projets/entries/${entry.id}`, {
    version: entry.version,
    data: { titre: { fr: 'Ancien titre' } },
    slug: 'projet',
  })

  // Désactivée : ni lien ni écran.
  await page.goto('/espaces/atelier-visuel/contenu/projets')
  await expect(page.getByRole('link', { name: 'Éditer sur le site' })).toHaveCount(0)
  await page.goto('/espaces/atelier-visuel/reglages#integration')
  await page.getByRole('checkbox', { name: 'Le site gère l’édition visuelle' }).check()
  await admin.call('patch', '/spaces/atelier-visuel', { previewUrl: `${SITE}/apercu` })
  await admin.close()

  await page.goto('/espaces/atelier-visuel/contenu/projets')
  await page.getByRole('link', { name: 'Éditer sur le site' }).click()
  await expect(page).toHaveURL(/\/espaces\/atelier-visuel\/sur-le-site/)
  const site = page.frameLocator('iframe[title="Le site, en mode édition"]')

  // Sur place : le titre se modifie dans la page, le brouillon s'enregistre.
  // Une zone porte le libellé « Modifier : Titre (français) » : on la trouve par son texte.
  await site.getByText('Ancien titre').click()
  const box = site.getByRole('textbox', { name: 'Titre (français)' })
  await box.fill('Nouveau titre')
  await box.press('Enter')
  await expect(site.getByText('Nouveau titre')).toBeVisible()
  await expect(page.getByText(/Enregistré à/)).toBeVisible()
  await expect(page.getByText('Nouveau titre').first()).toBeVisible()

  // « Ajouter » : un brouillon vide, ouvert sur la page d'aperçu, qu'on remplit sur place.
  await site.getByRole('button', { name: 'Ajouter un projet' }).click()
  const empty = site.locator('h1[data-dashility-field="titre"]')
  await expect(empty).toHaveAttribute('data-dashility-placeholder', 'Titre *')
  await empty.click()
  await site.getByRole('textbox', { name: 'Titre (français)' }).fill('Projet ajouté')
  await site.getByRole('textbox', { name: 'Titre (français)' }).press('Enter')
  await expect(site.getByText('Projet ajouté')).toBeVisible()
  await expect(page.getByText(/Enregistré à/)).toBeVisible()

  const check = await adminApi(browser)
  const list = await check.call('get', '/spaces/atelier-visuel/types/projets/entries')
  await check.close()
  expect(list.map((e: { title: string }) => e.title).sort()).toEqual([
    'Nouveau titre',
    'Projet ajouté',
  ])
})
