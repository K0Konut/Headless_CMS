import {
  type EntryData,
  type Field,
  type Locale,
  type PagePaths,
  EDIT_ENTRY_PARAM,
  fieldAt,
} from '@dashility/shared'

/** Écran « Sur le site » (V5), ouvert sur une page du site (chemin et paramètres). */
export const visualEditLink = (space: string, page?: string | null) =>
  `/espaces/${space}/sur-le-site${page ? `?page=${encodeURIComponent(page)}` : ''}`

/** Page d'une collection sur le site : l'adresse de ses pages sans l'identifiant
 *  (« /fr/projets/{slug} » → « /fr/projets »). */
export const collectionPage = (paths: PagePaths) =>
  paths.fr.replace('{slug}', '').replace(/\/+$/, '') || '/'

/** Page d'une entrée : son adresse en ligne si elle est publiée, sinon la page d'aperçu du site
 *  en mode édition (`dashility-entry`). Null si le site n'a ni l'une ni l'autre. */
export function entryPage(
  paths: PagePaths | null,
  entry: { id: string; slug: string | null; published: unknown },
  previewUrl: string | null | undefined,
) {
  if (paths && entry.published && entry.slug) return paths.fr.replace('{slug}', entry.slug)
  if (!previewUrl) return null
  const url = new URL(previewUrl)
  url.searchParams.set(EDIT_ENTRY_PARAM, entry.id)
  return url.pathname + url.search
}

/** Valeur d'un chemin dans une langue (`titre`, `etapes.0.nom`), pour la saisie sur place d'un
 *  texte riche ; null si elle est absente. */
export function valueAt(fields: Field[], data: EntryData, path: string, locale: Locale) {
  const field = fieldAt(fields, path)
  if (!field) return null
  const [key, index, sub] = path.split('.') as [string, string?, string?]
  const holder = sub === undefined ? data : (data[key] as EntryData[] | undefined)?.[Number(index)]
  const value = holder?.[sub ?? key]
  return (
    (field.translatable ? (value as Record<string, unknown> | undefined)?.[locale] : value) ?? null
  )
}
