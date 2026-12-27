import argon2 from 'argon2'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { upsertSuperAdmin } from '../src/auth/super-admin.js'
import { users } from '../src/db/schema.js'
import { PASSWORD, db, sessionCookie, useTestApp } from './helpers.js'

const ctx = useTestApp()
const server = () => ctx.app.getHttpServer()

function api(method: 'get' | 'post' | 'patch' | 'delete', path: string, cookie: string) {
  return request(server())[method](`/api${path}`).type('json').set('Cookie', cookie)
}

const PROJECTS = {
  slug: 'projets',
  kind: 'collection',
  name: 'Projets',
  entryLabel: 'un projet',
  fields: [{ key: 'title', label: 'Titre', type: 'text', required: true, translatable: true }],
}
const ABOUT = {
  slug: 'a-propos',
  kind: 'single',
  name: 'À propos',
  entryLabel: null,
  fields: [{ key: 'intro', label: 'Intro', type: 'text', required: false, translatable: true }],
}
const BASE = '/spaces/portfolio/types/projets/entries'

let admin: string

async function createEntry(data: object, slug: string) {
  const { body } = await api('post', BASE, admin).expect(201)
  const saved = await api('patch', `${BASE}/${body.id}`, admin)
    .send({ version: body.version, data, slug })
    .expect(200)
  return { id: body.id as string, version: saved.body.version as number }
}

beforeEach(async () => {
  await upsertSuperAdmin(db, 'admin@exemple.fr', PASSWORD)
  admin = sessionCookie(
    await request(server())
      .post('/api/auth/login')
      .send({ email: 'admin@exemple.fr', password: PASSWORD })
      .expect(200),
  )
  await api('post', '/spaces', admin)
    .send({ name: 'Portfolio', slug: 'portfolio', siteUrl: 'https://exemple.fr' })
    .expect(201)
  await api('post', '/spaces/portfolio/types', admin).send(PROJECTS).expect(201)
  await api('post', '/spaces/portfolio/types', admin).send(ABOUT).expect(201)
})

describe('réglage', () => {
  it('désactivée par défaut : la lecture répond visual_edit_disabled', async () => {
    const res = await api('get', '/spaces/portfolio/visual/projets', admin).expect(409)
    expect(res.body.error.code).toBe('visual_edit_disabled')
  })

  it('s’active par le super-admin, et /auth/me le dit', async () => {
    const res = await api('patch', '/spaces/portfolio', admin)
      .send({ visualEdit: true })
      .expect(200)
    expect(res.body.visualEdit).toBe(true)
    const me = await api('get', '/auth/me', admin).expect(200)
    expect(me.body.spaces[0].visualEdit).toBe(true)
  })
})

describe('lecture des brouillons', () => {
  beforeEach(async () => {
    await api('patch', '/spaces/portfolio', admin).send({ visualEdit: true }).expect(200)
  })

  it('renvoie la version en cours de chaque entrée, avec son identifiant et son adresse en ligne', async () => {
    const draft = await createEntry({ title: { fr: 'Brouillon' } }, 'brouillon')
    const online = await createEntry({ title: { fr: 'En ligne', en: 'Online' } }, 'en-ligne')
    const published = await api('post', `${BASE}/${online.id}/publish`, admin)
      .send({ version: online.version })
      .expect(200)
    // Modifié après publication : le brouillon change d'identifiant, la page en ligne non.
    await api('patch', `${BASE}/${online.id}`, admin)
      .send({
        version: published.body.version,
        data: { title: { fr: 'Modifié', en: 'Online' } },
        slug: 'nouveau',
      })
      .expect(200)
    const trashed = await createEntry({ title: { fr: 'Supprimé' } }, 'supprime')
    await api('delete', `${BASE}/${trashed.id}`, admin).expect(204)

    const res = await api('get', '/spaces/portfolio/visual/projets', admin).expect(200)
    expect(res.body).toHaveLength(2)
    const byId = Object.fromEntries(res.body.map((e: { id: string }) => [e.id, e]))
    expect(byId[draft.id]).toMatchObject({
      slug: 'brouillon',
      publishedSlug: null,
      status: 'draft',
      enComplete: false,
      fields: { title: 'Brouillon' },
    })
    expect(byId[online.id]).toMatchObject({
      slug: 'nouveau',
      publishedSlug: 'en-ligne',
      status: 'modified',
      fields: { title: 'Modifié' },
    })
  })

  it('en anglais, renvoie aussi une entrée incomplète, avec null pour ce qui manque', async () => {
    const { id } = await createEntry({ title: { fr: 'Brouillon' } }, 'brouillon')
    const res = await api('get', `/spaces/portfolio/visual/projets/${id}?locale=en`, admin).expect(
      200,
    )
    expect(res.body).toMatchObject({ id, enComplete: false, fields: { title: null } })
  })

  it('une entrée par identifiant ; une page unique en objet ; un inconnu en 404', async () => {
    await api(
      'get',
      '/spaces/portfolio/visual/projets/00000000-0000-4000-8000-000000000000',
      admin,
    ).expect(404)
    await api('get', '/spaces/portfolio/visual/projets/pas-un-uuid', admin).expect(404)
    await api('get', '/spaces/portfolio/visual/inconnu', admin).expect(404)
    const about = await api('get', '/spaces/portfolio/visual/a-propos', admin).expect(200)
    expect(about.body).toMatchObject({ status: 'draft', fields: { intro: null } })
  })

  it('un utilisateur qui n’est pas membre de l’espace reçoit 404', async () => {
    await db
      .insert(users)
      .values({ email: 'lea@exemple.fr', passwordHash: await argon2.hash(PASSWORD) })
    const stranger = sessionCookie(
      await request(server())
        .post('/api/auth/login')
        .send({ email: 'lea@exemple.fr', password: PASSWORD })
        .expect(200),
    )
    await api('get', '/spaces/portfolio/visual/projets', stranger).expect(404)
  })
})
