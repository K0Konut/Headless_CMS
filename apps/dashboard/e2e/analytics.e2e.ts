import { expect, test } from '@playwright/test'
import { adminApi } from './fixtures'

/** Envoi comme le script de collecte du site, directement à l'API des tests (port 3100). */
async function beacon(key: string, t: 'view' | 'cv', p: string) {
  const res = await fetch('http://localhost:3100/api/e', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      Origin: 'https://exemple.fr',
      'User-Agent': 'Mozilla/5.0 Firefox/140.0',
    },
    body: JSON.stringify({ k: key, t, p, r: t === 'view' ? 'www.linkedin.com' : undefined }),
  })
  expect(res.status).toBe(204)
}

test('le premier événement remplace l’état vide, sans recharger la page', async ({
  browser,
  page,
}) => {
  const admin = await adminApi(browser)
  const { publicKey } = await admin.call('get', '/spaces/portfolio')
  await admin.close()

  await page.goto('/espaces/portfolio/analytics')
  await expect(page.getByText('Aucune donnée pour l’instant')).toBeVisible()

  await beacon(publicKey, 'view', '/projets/cms')
  await beacon(publicKey, 'cv', '/projets/cms')

  // Le temps réel reste connecté hors de son onglet : la vue d'ensemble se met à jour.
  await expect(page.getByText('Aucune donnée pour l’instant')).toHaveCount(0)
  const tiles = page.locator('dl')
  await expect(tiles).toContainText('Vues1')
  await expect(tiles).toContainText('CV téléchargés1')
  await expect(tiles).toContainText('Taux de conversion100 %')

  // Un onglet par info ; la connexion ouverte depuis la vue d'ensemble a reçu les événements.
  const tabs = page.getByRole('navigation', { name: 'Sections d’Analytics' })
  await tabs.getByRole('link', { name: 'Provenances' }).click()
  await expect(page).toHaveURL('/espaces/portfolio/analytics/provenances')
  await expect(page.getByRole('region', { name: 'Provenances' })).toContainText('LinkedIn')
  await expect(tiles).toHaveCount(0)

  await tabs.getByRole('link', { name: 'Temps réel' }).click()
  const live = page.getByRole('region', { name: 'Temps réel' })
  await expect(live.getByRole('listitem').filter({ hasText: '/projets/cms' })).toHaveCount(2)
  await expect(live).toContainText('1 vue sur les 30 dernières minutes')
})

test('la période se choisit dans l’URL et l’export suit la période', async ({ page }) => {
  await page.goto('/espaces/portfolio/analytics?periode=7j')
  await expect(page.getByRole('combobox', { name: 'Période' })).toHaveText('7 derniers jours')
  // La période suit d'un onglet à l'autre.
  await page
    .getByRole('navigation', { name: 'Sections d’Analytics' })
    .getByRole('link', { name: 'Pages' })
    .click()
  await expect(page).toHaveURL('/espaces/portfolio/analytics/pages?periode=7j')

  const href = await page.getByRole('link', { name: 'Exporter en CSV' }).getAttribute('href')
  expect(href).toMatch(
    /\/api\/spaces\/portfolio\/analytics\/export\.csv\?from=\d{4}-\d{2}-\d{2}&to=/,
  )
  const csv = await page.request.get(href!)
  expect(await csv.text()).toContain('date,type,page,provenance')

  await page.getByRole('combobox', { name: 'Période' }).click()
  await page.getByRole('option', { name: 'Personnalisée' }).click()
  await expect(page).toHaveURL(/du=\d{4}-\d{2}-\d{2}&au=\d{4}-\d{2}-\d{2}/)
  await expect(page.getByLabel('Du', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Au', { exact: true })).toBeVisible()
})

test('la pause arrête le temps réel', async ({ browser, page }) => {
  const admin = await adminApi(browser)
  const { publicKey } = await admin.call('get', '/spaces/portfolio')
  await admin.close()

  await page.goto('/espaces/portfolio/analytics/temps-reel')
  const live = page.getByRole('region', { name: 'Temps réel' })
  await live.getByRole('button', { name: 'Mettre le temps réel en pause' }).click()
  await beacon(publicKey, 'view', '/pendant-la-pause')
  await page.waitForTimeout(500)
  await expect(live.getByText('/pendant-la-pause')).toHaveCount(0)

  // La reprise recharge l'état : l'événement manqué apparaît.
  await live.getByRole('button', { name: 'Reprendre le temps réel' }).click()
  await expect(live.getByRole('listitem').filter({ hasText: '/pendant-la-pause' })).toBeVisible()
})
