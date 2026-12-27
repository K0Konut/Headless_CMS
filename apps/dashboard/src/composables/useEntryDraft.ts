import {
  type EntryData,
  entrySlugSchema,
  entryStatus,
  entryTitle,
  isEnComplete,
  publicationIssues,
  publicationMessage,
} from '@dashility/shared'
import { computed, nextTick, onScopeDispose, reactive, ref, watch } from 'vue'
import { usePreview } from '@/composables/usePreview'
import { ApiError, api, errorMessage } from '@/lib/api'
import { type ContentType, type Entry, type EntryVersion, entryLabel } from '@/lib/content'
import { formatLongDateTime, formatTime, plural } from '@/lib/format'
import { slugify } from '@/lib/slug'
import { useContentStore } from '@/stores/content'
import { useSessionStore } from '@/stores/session'

/**
 * Une entrée en cours d'édition (document UX, « Éditeur d'entrée ») : chargement, sauvegarde
 * automatique, conflits de version, publication, programmation, historique et aperçu. Partagé par
 * l'éditeur et l'écran « Sur le site » (V5), qui n'en diffèrent que par l'affichage.
 * `onIssue` met le focus sur un champ fautif ; `onDeleted` suit la mise à la corbeille.
 */
export function useEntryDraft(
  target: { space: string; type: ContentType; entryId: string },
  options: { onIssue: (path: string) => void; onDeleted: () => unknown },
) {
  const content = useContentStore()

  const base = computed(
    () =>
      `/spaces/${encodeURIComponent(target.space)}/types/${encodeURIComponent(target.type.slug)}/entries/${encodeURIComponent(target.entryId)}`,
  )
  const isCollection = computed(() => target.type.kind === 'collection')

  const entry = ref<Entry | null>(null)
  // Historique (V4) : panneau ouvert, et version affichée en lecture seule (null : on édite).
  const historyOpen = ref(false)
  const viewing = ref<(EntryVersion & { data: EntryData }) | null>(null)
  const loadError = ref('')
  const data = ref<EntryData>({})
  const slug = ref('')
  /** Version de l'entrée côté serveur, renvoyée à chaque sauvegarde. */
  let version = 0

  type SaveState = 'saved' | 'saving' | 'error' | 'conflict'
  const state = ref<SaveState>('saved')
  const saveError = ref('')
  /** Identifiant d'URL refusé (déjà pris) : le contenu est enregistré, pas l'identifiant. */
  const slugError = ref('')
  /** Format invalide : l'identifiant n'est pas envoyé, l'entrée garde le précédent. */
  const slugInvalid = computed(() =>
    slug.value ? !entrySlugSchema.safeParse(slug.value).success : false,
  )
  // Ce qui a été chargé ou enregistré en dernier : la saisie est « en attente » tant qu'elle en
  // diffère (revenir à la valeur enregistrée n'a donc rien à envoyer).
  const snapshot = () => JSON.stringify([data.value, slug.value])
  const lastSaved = ref('')
  const pending = computed(() => !!entry.value && snapshot() !== lastSaved.value)
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading = false
  /** Sauvegarde en cours : partir de l'écran l'attend au lieu de croire la saisie perdue. */
  let inFlight: Promise<void> | null = null

  async function load() {
    loading = true
    loadError.value = ''
    // Une autre entrée (même composant pour toutes les pages uniques) : sa version ouverte n'a
    // plus de sens.
    viewing.value = null
    historyOpen.value = false
    clearTimeout(timer)
    try {
      apply(await api<Entry>(base.value))
      state.value = 'saved'
      slugError.value = ''
    } catch (err) {
      loadError.value = errorMessage(err)
    }
    await nextTick()
    loading = false
  }
  watch(base, load, { immediate: true })

  /** Affiche une entrée lue ou renvoyée par une action : on reprend là où on s'était arrêté, les
   *  modifications en attente, sinon la version publiée. */
  function apply(loaded: Entry) {
    entry.value = loaded
    version = loaded.version
    data.value = structuredClone(loaded.draft ?? loaded.published ?? {})
    slug.value = loaded.draftSlug ?? loaded.slug ?? ''
    lastSaved.value = snapshot()
  }

  const title = computed(() => entryTitle(target.type.fields, data.value))

  // L'identifiant d'URL suit le titre tant que l'entrée n'a jamais été publiée et qu'il est celui
  // généré à partir du titre (document UX, « Identifiant d'URL »).
  watch(title, (next, previous) => {
    if (loading || !isCollection.value || entry.value?.publishedAt) return
    if (slug.value === slugify(previous)) slug.value = slugify(next)
  })

  // Sauvegarde automatique, une seconde après la dernière modification.
  watch(snapshot, () => {
    clearTimeout(timer)
    if (pending.value) timer = setTimeout(save, 1000)
  })

  function save(): Promise<void> {
    clearTimeout(timer)
    if (inFlight) return inFlight
    if (!pending.value || state.value === 'conflict') return Promise.resolve()
    inFlight = send().finally(() => (inFlight = null))
    return inFlight
  }

  async function send() {
    const sent = snapshot()
    state.value = 'saving'
    // Identifiant mal formé : on garde le précédent plutôt que de refuser tout l'enregistrement.
    const nextSlug = slugInvalid.value
      ? (entry.value!.draftSlug ?? entry.value!.slug)
      : slug.value || null
    try {
      const saved = await api<Entry & { slugError?: string }>(base.value, {
        method: 'PATCH',
        body: { version, data: data.value, ...(isCollection.value && { slug: nextSlug }) },
      })
      version = saved.version
      entry.value = saved
      lastSaved.value = sent
      state.value = 'saved'
      saveError.value = ''
      slugError.value = saved.slugError ?? ''
    } catch (err) {
      if (await reloadIfStale(err)) return
      const conflict = err instanceof ApiError && err.status === 409
      state.value = conflict ? 'conflict' : 'error'
      saveError.value = conflict ? '' : errorMessage(err)
      return
    }
    // Des modifications sont arrivées pendant l'envoi.
    if (pending.value) timer = setTimeout(save, 1000)
  }

  const status = computed(() => (entry.value ? entryStatus(entry.value) : 'draft'))
  const enComplete = computed(() => isEnComplete(target.type.fields, data.value))
  const savedAt = computed(() => (entry.value ? formatTime(entry.value.updatedAt) : ''))

  // ── Publication (document UX, « Éditeur d'entrée ») ────────────────────────────────────

  /** Les contrôles de publication s'affichent après une première tentative, puis suivent la
   *  saisie : un champ corrigé perd son erreur. */
  const checking = ref(false)
  const issues = computed(() =>
    checking.value ? publicationIssues(target.type, data.value, slug.value || null) : [],
  )
  const errors = computed(() => Object.fromEntries(issues.value.map((i) => [i.path, i.message])))

  const busy = ref(false)
  const actionError = ref('')
  const deployRefresh = ref(0)
  /** Annonce des actions réussies aux lecteurs d'écran (document UX : « Publié » est annoncé). */
  const announcement = ref('')
  let deleted = false

  /** Avant une action, la saisie doit être enregistrée : l'API agit sur la version qu'elle a. */
  async function saveFirst() {
    actionError.value = ''
    await save()
    if (state.value === 'saved' && !pending.value) return true
    if (state.value !== 'conflict') {
      actionError.value = 'La saisie n’est pas enregistrée : réessayez avant de continuer.'
    }
    return false
  }

  /** La programmation a changé ailleurs (programmée dans un autre onglet, ou déjà publiée par la
   *  tâche) : on relit l'entrée, dont l'état s'explique de lui-même. */
  async function reloadIfStale(err: unknown) {
    if (!(err instanceof ApiError) || !['entry_scheduled', 'not_scheduled'].includes(err.code)) {
      return false
    }
    await load()
    return true
  }

  /** Action sur l'entrée (publier, programmer…) : l'entrée renvoyée par l'API remplace
   *  l'affichée, et l'action réussie est annoncée. */
  async function act(
    path: 'publish' | 'discard' | 'unpublish' | 'schedule' | `versions/${number}/restore`,
    done: string,
    request: { method: 'POST' | 'PUT' | 'DELETE'; body?: object } = {
      method: 'POST',
      body: { version },
    },
  ) {
    busy.value = true
    actionError.value = ''
    showRestored.value = false
    try {
      apply(await api<Entry>(`${base.value}/${path}`, request))
      checking.value = false
      announcement.value = done
      // Publier ou dépublier demande un déploiement : son état est relu.
      if (path === 'publish' || path === 'unpublish') deployRefresh.value++
      return true
    } catch (err) {
      if (await reloadIfStale(err)) {
        // L'état relu explique ce qui s'est passé.
      } else if (err instanceof ApiError && err.status === 409) {
        state.value = 'conflict'
      } else {
        actionError.value = errorMessage(err)
      }
      return false
    } finally {
      busy.value = false
    }
  }

  /** Avant de publier ou de programmer : la saisie est enregistrée, les contrôles de publication
   *  passent, et une version anglaise incomplète est confirmée. */
  async function readyToPublish(verb: 'Publier' | 'Programmer') {
    if (!(await saveFirst())) return false
    checking.value = true
    if (issues.value.length) {
      actionError.value = publicationMessage(issues.value)
      options.onIssue(issues.value[0]!.path)
      return false
    }
    return (
      enComplete.value ||
      window.confirm(
        `La version anglaise est incomplète : cette entrée sera masquée sur le site en anglais. ${verb} quand même ?`,
      )
    )
  }

  async function publish() {
    if (!(await readyToPublish('Publier'))) return
    await act('publish', status.value === 'draft' ? 'Entrée publiée.' : 'Modifications publiées.')
  }

  /** Action confirmée : la saisie est d'abord enregistrée, puis la question posée. */
  async function confirmAndAct(action: 'discard' | 'unpublish', question: string, done: string) {
    if ((await saveFirst()) && window.confirm(question)) await act(action, done)
  }
  const discard = () =>
    confirmAndAct(
      'discard',
      'Annuler les modifications et revenir à la version en ligne ?',
      'Modifications annulées : la version en ligne est rétablie.',
    )
  const unpublish = () =>
    confirmAndAct(
      'unpublish',
      'Dépublier cette entrée ? Elle repasse en brouillon et sera retirée du site au prochain déploiement.',
      'Entrée dépubliée : elle est de nouveau en brouillon.',
    )

  /** Citée par un champ Relation (V4) : elle disparaîtra de ces entrées sur le site, on demande. */
  async function confirmCitations() {
    const citing = await api<{ type: { name: string }; title: string }[]>(`${base.value}/citations`)
    if (!citing.length) return true
    const names = citing.slice(0, 2).map((c) => entryLabel(c.type.name, c.title))
    const more = citing.length > 2 ? '…' : ''
    return window.confirm(
      `« ${title.value || 'Sans titre'} » est relié à ${plural(citing.length, 'entrée')} (${names.join(', ')}${more}). Il disparaîtra de ces entrées sur le site. Mettre à la corbeille ?`,
    )
  }

  /** « Supprimer » met à la corbeille : la liste propose « Annuler » (V4). Pas de confirmation,
   *  sauf si l'entrée est citée par un champ Relation (`confirmCitations`). */
  async function remove() {
    // La saisie en cours part avec l'entrée : restaurée, elle revient complète.
    if (!(await saveFirst())) return
    busy.value = true
    actionError.value = ''
    try {
      if (!(await confirmCitations())) return
      await api(base.value, { method: 'DELETE' })
      deleted = true
      content.trashed = {
        space: target.space,
        type: target.type.slug,
        id: target.entryId,
        title: title.value || 'Sans titre',
      }
      await options.onDeleted()
    } catch (err) {
      actionError.value = errorMessage(err)
    } finally {
      busy.value = false
    }
  }

  /** Avant de quitter l'écran : la saisie est enregistrée, sinon on demande. */
  async function confirmLeave() {
    if (deleted) return true
    await save()
    return (
      !pending.value ||
      window.confirm('Vos dernières modifications ne sont pas enregistrées. Quitter quand même ?')
    )
  }

  // ── Publication programmée (V3, document UX « Publication programmée ») ─────────────────

  /** Programmée : la version est figée, les champs sont en lecture seule. */
  const scheduled = computed(() => !!entry.value?.scheduledAt)
  const panelOpen = ref(false)

  // ── Historique (V4, document UX « Historique, dans l'éditeur ») ──────────────────────────

  /** Après une restauration, l'annonce reste visible (document UX). */
  const showRestored = ref(false)

  async function viewVersion(number: number) {
    actionError.value = ''
    try {
      viewing.value = await api(`${base.value}/versions/${number}`)
      historyOpen.value = false
    } catch (err) {
      actionError.value = errorMessage(err)
    }
  }

  /** Le contenu de la version remplace le brouillon ; rien n'est publié. */
  async function restoreVersion() {
    const number = viewing.value!.number
    if (!(await saveFirst())) return
    if (
      entry.value?.draft &&
      !window.confirm('Les modifications non publiées seront remplacées. Continuer ?')
    ) {
      return
    }
    if (!(await act(`versions/${number}/restore`, ''))) return
    viewing.value = null
    showRestored.value = true
    // La version en ligne, restaurée telle quelle : l'API ne garde pas de brouillon.
    announcement.value = entry.value?.draft
      ? `Version ${number} restaurée dans le brouillon. Relisez-la, puis publiez.`
      : `Version ${number} restaurée : c’est déjà la version en ligne, rien à publier.`
  }

  async function scheduleAt(at: string) {
    if (!(await readyToPublish('Programmer'))) {
      // Des champs à corriger : le panneau se ferme pour les laisser voir.
      if (issues.value.length) panelOpen.value = false
      return
    }
    const done = `Publication programmée le ${formatLongDateTime(at)}.`
    if (await act('schedule', done, { method: 'PUT', body: { version, at } })) {
      panelOpen.value = false
    }
  }

  // ── Prévisualisation (V3, document UX « Prévisualisation ») ──────────────────────────────

  const session = useSessionStore()
  const isSuperAdmin = computed(() => !!session.me?.user.isSuperAdmin)
  const previewUrl = computed(() => session.spaces.find((s) => s.slug === target.space)?.previewUrl)

  /** Avant un aperçu, la saisie est enregistrée, y compris ce qui a été tapé pendant un envoi en
   *  cours. Si elle ne peut pas l'être, l'aperçu montre la dernière version enregistrée et
   *  l'éditeur le dit. */
  async function saveForPreview() {
    await save()
    if (state.value === 'saved' && pending.value) await save()
    if (state.value !== 'saved' || pending.value) {
      actionError.value =
        'La saisie n’est pas enregistrée : l’aperçu montre la dernière version enregistrée.'
    }
  }
  const preview = usePreview(base, saveForPreview, busy, actionError)

  /** Saisie déjà en échec : on prévient avant d'ouvrir l'aperçu (document UX). */
  const confirmUnsaved = () =>
    !['error', 'conflict'].includes(state.value) ||
    window.confirm(
      'La saisie n’est pas enregistrée : l’aperçu montrera la dernière version enregistrée. Continuer ?',
    )
  const openPreview = () => confirmUnsaved() && preview.open()
  const copyPreview = () => confirmUnsaved() && preview.copy()
  const hasMenu = computed(
    () =>
      status.value !== 'draft' || isCollection.value || !!previewUrl.value || isSuperAdmin.value,
  )

  const unschedule = (done = 'Programmation annulée.') =>
    act('schedule', done, { method: 'DELETE' })

  async function editEntry() {
    if (!window.confirm('Modifier l’entrée annule la publication programmée. Continuer ?')) return
    await unschedule('Programmation annulée : l’entrée est modifiable.')
  }

  /** Issue de la dernière programmation, tant que l'entrée n'a pas été réécrite. */
  const outcome = computed(() => {
    const last = entry.value?.lastSchedule
    if (!last || scheduled.value) return null
    const planned = formatLongDateTime(last.plannedAt)
    const late = Date.parse(last.at) - Date.parse(last.plannedAt) > 2 * 60_000
    if (last.outcome === 'published') {
      return {
        error: false,
        text: late
          ? `Publiée le ${formatLongDateTime(last.at)}, au lieu du ${planned} (le serveur était arrêté).`
          : `Publiée le ${planned}, comme prévu.`,
      }
    }
    if (last.outcome === 'cancelled') {
      return {
        error: false,
        text: `La publication programmée du ${planned} a été annulée : l’entrée a été modifiée (par un membre ou par un changement de structure).`,
        again: true,
      }
    }
    return {
      error: true,
      text: `La publication programmée du ${planned} a échoué : ${last.message ?? 'erreur inconnue'}.`,
    }
  })

  /** Relit l'entrée après l'heure prévue. Pas encore traitée (serveur arrêté ou en retard) : on
   *  réessaie dans une minute. */
  async function checkOutcome() {
    await load()
    const at = entry.value?.scheduledAt
    if (at && Date.parse(at) < Date.now()) outcomeTimer = setTimeout(checkOutcome, 60_000)
  }

  // Une fois l'heure prévue passée, l'issue est relue (la tâche passe chaque minute).
  let outcomeTimer: ReturnType<typeof setTimeout> | undefined
  watch(
    () => entry.value?.scheduledAt,
    (at) => {
      clearTimeout(outcomeTimer)
      if (!at) return
      const wait = Math.max(0, Date.parse(at) - Date.now() + 75_000)
      // setTimeout ne sait pas attendre plus de 24 jours : au-delà, on relira à la prochaine visite.
      if (wait < 2 ** 31 - 1) outcomeTimer = setTimeout(checkOutcome, wait)
    },
  )
  const onUnload = (event: BeforeUnloadEvent) => {
    if (pending.value || state.value === 'saving') event.preventDefault()
  }
  window.addEventListener('beforeunload', onUnload)
  // `onScopeDispose` plutôt que `onBeforeUnmount` : l'écran « Sur le site » crée une entrée par
  // portée d'effets, hors du `setup` d'un composant.
  onScopeDispose(() => {
    clearTimeout(timer)
    clearTimeout(outcomeTimer)
    window.removeEventListener('beforeunload', onUnload)
  })

  // Pour les composants qui reçoivent l'entrée en prop (`EntryActions`) : ils ne la modifient pas
  // directement.
  const closeVersion = () => (viewing.value = null)
  const openSchedule = (open: boolean) => (panelOpen.value = open)
  const openHistory = (open: boolean) => (historyOpen.value = open)

  // `reactive` : les gabarits lisent `draft.busy` sans `.value`, y compris dans `EntryActions`.
  return reactive({
    base,
    isCollection,
    entry,
    loadError,
    data,
    slug,
    title,
    state,
    saveError,
    slugError,
    slugInvalid,
    pending,
    savedAt,
    status,
    enComplete,
    errors,
    busy,
    actionError,
    deployRefresh,
    announcement,
    scheduled,
    panelOpen,
    historyOpen,
    viewing,
    showRestored,
    isSuperAdmin,
    previewUrl,
    preview,
    hasMenu,
    outcome,
    load,
    save,
    publish,
    discard,
    unpublish,
    remove,
    confirmLeave,
    viewVersion,
    restoreVersion,
    scheduleAt,
    unschedule,
    editEntry,
    openPreview,
    copyPreview,
    closeVersion,
    openSchedule,
    openHistory,
  })
}

export type EntryDraft = ReturnType<typeof useEntryDraft>
