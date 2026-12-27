<script setup lang="ts">
import {
  EDIT_PARAM,
  type Locale,
  type SiteMessage,
  englishGaps,
  fieldAt,
  setValueAt,
} from '@dashility/shared'
import { ArrowLeft, Settings } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import {
  type EffectScope,
  computed,
  effectScope,
  onBeforeUnmount,
  reactive,
  ref,
  shallowReactive,
  toRaw,
  watch,
} from 'vue'
import { RouterLink, onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import EntryActions from '@/components/content/EntryActions.vue'
import StatusBadges from '@/components/content/StatusBadges.vue'
import VisualPanel from '@/components/content/VisualPanel.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type EntryDraft, useEntryDraft } from '@/composables/useEntryDraft'
import { useSiteFrame } from '@/composables/useSiteFrame'
import { api, errorMessage } from '@/lib/api'
import type { ContentType, Entry } from '@/lib/content'
import { entryPage, valueAt } from '@/lib/visual'
import { useContentStore } from '@/stores/content'
import { useSessionStore } from '@/stores/session'

/** Écran « Sur le site » (V5, document UX « V5 : édition visuelle sur le site ») : le site de
 *  l'espace dans un cadre, en mode édition, sous une barre qui porte l'entrée en cours. */
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const content = useContentStore()

const slug = String(route.params.espace)
const space = computed(() => session.spaces.find((s) => s.slug === slug)!)
const isSuperAdmin = computed(() => !!session.me?.user.isSuperAdmin)
const isMobile = useMediaQuery('(max-width: 767px)')
// Les types sont envoyés au site à son ouverture : on les attend avant de lui répondre.
const typesLoaded = content.load(slug)
const types = computed(() => content.types ?? [])

const siteOrigin = () => new URL(space.value.siteUrl).origin
/** Adresse chargée dans le cadre : fixée à l'ouverture. Les navigations dans le site ne la
 *  changent pas (le cadre se rechargerait) : elles mettent à jour `?page=` seulement. */
const src = (() => {
  const url = new URL(String(route.query.page ?? '/'), space.value.siteUrl)
  // Une adresse d'un autre site dans `?page=` ne sort pas du site de l'espace.
  if (url.origin !== siteOrigin()) return `${space.value.siteUrl}/?${EDIT_PARAM}=1`
  url.searchParams.set(EDIT_PARAM, '1')
  return url.href
})()
const path = ref(String(route.query.page ?? '/'))
const locale = ref<Locale>('fr')

// ── Entrées touchées depuis l'ouverture : une par portée d'effets, gardées jusqu'à la sortie ──

type Loaded = { type: ContentType; draft: EntryDraft; scope: EffectScope; ready: Promise<void> }
const drafts = shallowReactive(new Map<string, Loaded>())
/** Entrée → type, appris des données envoyées au site. */
const entryTypes = new Map<string, string>()
const currentId = ref<string | null>(null)
const current = computed(() => (currentId.value ? drafts.get(currentId.value) : undefined))
/** Saisie sur place en cours (`begin`) : la page ne re-rend pas cette entrée avant la fin, et
 *  seule une saisie sur cette zone est acceptée. */
let editing: { entry: string; path: string } | null = null
/** Entrée de la page annoncée avant que son type soit connu : elle devient l'entrée en cours
 *  dès que le site a lu ses données. */
let pendingPage: string | null = null

function draftFor(id: string) {
  const existing = drafts.get(id)
  if (existing) return existing
  const type = types.value.find((t) => t.slug === entryTypes.get(id))
  if (!type) return null
  const scope = effectScope()
  const draft = scope.run(() =>
    useEntryDraft(reactive({ space: slug, type, entryId: id }), {
      onIssue: (path) => showIssue(id, path),
      onDeleted: () => {
        drafts.get(id)?.scope.stop()
        drafts.delete(id)
        currentId.value = null
        frame.post({ type: 'changed', contentType: type.slug, entry: id })
      },
    }),
  )!
  const ready = new Promise<void>((resolve) => {
    scope.run(() =>
      watch(
        () => !!draft.entry || !!draft.loadError,
        (done) => done && resolve(),
        { immediate: true },
      ),
    )
  })
  // Chaque enregistrement ou action change la version : la page relit l'entrée.
  scope.run(() =>
    watch(
      () => draft.entry?.version,
      (version, previous) => previous !== undefined && version !== previous && changed(id),
    ),
  )
  const loaded = { type, draft, scope, ready }
  drafts.set(id, loaded)
  return loaded
}
onBeforeUnmount(() => drafts.forEach((d) => d.scope.stop()))

function changed(id: string) {
  const type = drafts.get(id)?.type ?? types.value.find((t) => t.slug === entryTypes.get(id))
  if (editing?.entry === id || !type) return
  frame.post({ type: 'changed', contentType: type.slug, entry: id })
}

// ── Panneau ─────────────────────────────────────────────────────────────────────────────────

const panelOpen = ref(false)
const panelPath = ref('')
function openPanel(id: string, path: string) {
  if (!draftFor(id)) return
  currentId.value = id
  panelPath.value = path
  panelOpen.value = true
}

/** Publication refusée : les zones fautives s'entourent, la première prend le focus ; un champ
 *  qui ne se saisit pas sur place s'ouvre dans le panneau. */
function showIssue(id: string, path: string) {
  const loaded = drafts.get(id)!
  frame.post({ type: 'errors', entry: id, paths: Object.keys(loaded.draft.errors) })
  // `titre.fr` désigne le champ `titre` : la langue n'est pas une partie du chemin de la zone.
  const zone = path.replace(/\.(fr|en)$/, '')
  const field = fieldAt(loaded.type.fields, zone)
  const inline = field?.type === 'text' || field?.type === 'richtext'
  if (inline) frame.post({ type: 'focus', entry: id, path: zone })
  else openPanel(id, zone.split('.')[0]!)
}

// ── Messages du site ─────────────────────────────────────────────────────────────────────────

const frameEl = ref<HTMLIFrameElement>()
const frame = useSiteFrame(frameEl, siteOrigin, (m) => void handle(m))

async function handle(m: SiteMessage) {
  switch (m.type) {
    case 'ready':
      await typesLoaded
      path.value = m.path
      locale.value = m.locale
      pendingPage = m.page
      currentId.value = m.page && draftFor(m.page) ? m.page : null
      void router.replace({ query: { page: m.path } })
      frame.post({
        type: 'init',
        locale: m.locale,
        types: types.value.map(({ slug, kind, entryLabel, fields }) => ({
          slug,
          kind,
          entryLabel,
          fields,
        })),
      })
      break
    case 'content': {
      const base = `/spaces/${encodeURIComponent(slug)}/visual/${encodeURIComponent(m.contentType)}`
      try {
        const data = await api<{ id: string } | { id: string }[]>(
          `${base}${m.entry ? `/${m.entry}` : ''}?locale=${m.locale}`,
        )
        for (const e of Array.isArray(data) ? data : [data]) entryTypes.set(e.id, m.contentType)
        frame.post({ type: 'content', request: m.request, data })
        if (pendingPage && !currentId.value && draftFor(pendingPage)) currentId.value = pendingPage
      } catch (err) {
        frame.post({ type: 'content', request: m.request, error: errorMessage(err) })
      }
      break
    }
    case 'begin': {
      const loaded = draftFor(m.entry)
      if (!loaded) return
      editing = { entry: m.entry, path: m.path }
      currentId.value = m.entry
      if (fieldAt(loaded.type.fields, m.path)?.type !== 'richtext') return
      await loaded.ready
      const value = valueAt(loaded.type.fields, loaded.draft.data, m.path, locale.value)
      frame.post({ type: 'value', entry: m.entry, path: m.path, value })
      break
    }
    case 'edit': {
      // Seulement la zone ouverte par `begin` : le site n'écrit pas ailleurs à notre insu.
      if (editing?.entry !== m.entry || editing.path !== m.path) return
      const loaded = draftFor(m.entry)
      if (!loaded) return
      await loaded.ready
      // Programmée : lecture seule, comme dans le formulaire.
      if (loaded.draft.scheduled || !loaded.draft.entry) return
      // `toRaw` : `setValueAt` copie les valeurs avec `structuredClone`, qui refuse un proxy Vue.
      const data = toRaw(loaded.draft.data)
      const next = setValueAt(loaded.type.fields, data, m.path, m.locale, m.value)
      if (next) loaded.draft.data = next
      break
    }
    case 'end': {
      if (editing?.entry !== m.entry || editing.path !== m.path) return
      editing = null
      const loaded = drafts.get(m.entry)
      // Rien en cours d'envoi : la page relit l'entrée tout de suite ; sinon, à l'enregistrement.
      if (loaded && !loaded.draft.pending && loaded.draft.state !== 'saving') changed(m.entry)
      break
    }
    case 'open':
      openPanel(m.entry, m.path)
      break
    case 'add':
      await add(m.contentType)
      break
  }
}

/** « Ajouter » : un brouillon vide, ouvert sur sa page (la page d'aperçu du site). Sans page
 *  d'aperçu, le formulaire de l'entrée s'ouvre dans un nouvel onglet. */
const addError = ref('')
async function add(typeSlug: string) {
  const type = types.value.find((t) => t.slug === typeSlug)
  if (!type || type.kind !== 'collection') return
  addError.value = ''
  try {
    const created = await api<Entry>(
      `/spaces/${encodeURIComponent(slug)}/types/${encodeURIComponent(typeSlug)}/entries`,
      { method: 'POST' },
    )
    entryTypes.set(created.id, typeSlug)
    const page = entryPage(type.paths, created, space.value.previewUrl)
    if (page) frame.post({ type: 'navigate', path: page })
    else open(`/espaces/${slug}/contenu/${typeSlug}/${created.id}`, '_blank')
  } catch (err) {
    addError.value = errorMessage(err)
  }
}

// ── Barre ────────────────────────────────────────────────────────────────────────────────────

function switchLocale(next: Locale) {
  locale.value = next
  frame.post({ type: 'locale', locale: next })
}

const gaps = computed(() =>
  current.value ? englishGaps(current.value.type.fields, current.value.draft.data) : [],
)
function labelOf(path: string) {
  const fields = current.value!.type.fields
  const [key, index] = path.split('.')
  const top = fieldAt(fields, key!)
  const sub = path.split('.').length > 2 ? fieldAt(fields, path) : null
  return sub ? `${top?.label} ${Number(index) + 1} · ${sub.label}` : (top?.label ?? path)
}
/** Un champ anglais manquant : on passe en anglais et on y va (zone, sinon panneau). */
function goToGap(path: string) {
  if (locale.value !== 'en') switchLocale('en')
  showIssue(current.value!.draft.entry!.id, path)
}

const quit = () => (history.state?.back ? router.back() : router.push(`/espaces/${slug}/contenu`))

// On ne quitte pas l'écran avec une saisie non enregistrée, comme l'éditeur.
onBeforeRouteLeave(async (to) => {
  if (to.name === 'visual') return true
  for (const { draft } of drafts.values()) if (!(await draft.confirmLeave())) return false
  return true
})

watch(
  () => isMobile.value,
  (mobile) => mobile || frame.loading(),
  { immediate: true },
)
</script>

<template>
  <!-- Sous 768 px, un site, un cadre et un panneau ne tiennent pas (document UX). -->
  <main v-if="isMobile" class="grid min-h-dvh place-content-center gap-4 p-6 text-center">
    <p>L’édition sur le site demande un écran plus large.</p>
    <RouterLink :to="`/espaces/${slug}/contenu`" class="underline underline-offset-4">
      Ouvrir Contenu
    </RouterLink>
  </main>

  <main v-else-if="!space.visualEdit" class="grid min-h-dvh place-content-center gap-4 p-6">
    <p>L’édition visuelle n’est pas activée pour cet espace.</p>
    <RouterLink
      v-if="isSuperAdmin"
      :to="`/espaces/${slug}/reglages#integration`"
      class="underline underline-offset-4"
    >
      L’activer dans Réglages › Intégration
    </RouterLink>
  </main>

  <div v-else class="grid h-dvh grid-rows-[auto_minmax(0,1fr)]">
    <header class="grid gap-2 border-b bg-background px-4 py-2">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="ghost" size="sm" @click="quit">
          <ArrowLeft aria-hidden="true" />Quitter
        </Button>
        <code class="max-w-64 truncate text-sm text-muted-foreground" :title="path">{{
          path
        }}</code>
        <div class="flex gap-1" role="group" aria-label="Langue de la page">
          <Button
            v-for="l in ['fr', 'en'] as const"
            :key="l"
            size="sm"
            :variant="locale === l ? 'default' : 'outline'"
            :aria-pressed="locale === l"
            :lang="l"
            @click="switchLocale(l)"
          >
            {{ l.toUpperCase() }}
          </Button>
        </div>
        <template v-if="current?.draft.entry">
          <span class="font-medium">{{
            current.type.kind === 'collection'
              ? current.draft.title || 'Sans titre'
              : current.type.name
          }}</span>
          <StatusBadges
            :status="current.draft.status"
            :en-complete="!gaps.length"
            :scheduled-at="current.draft.entry.scheduledAt"
          />
          <DropdownMenu v-if="gaps.length">
            <DropdownMenuTrigger as-child>
              <Button variant="outline" size="sm">EN incomplet ({{ gaps.length }})</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem v-for="gap in gaps" :key="gap" @select="goToGap(gap)">
                {{ labelOf(gap) }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <span class="text-sm text-muted-foreground">
            <template v-if="current.draft.state === 'saving'">Enregistrement…</template>
            <template v-else-if="current.draft.state === 'saved' && !current.draft.pending"
              >Enregistré à {{ current.draft.savedAt }}</template
            >
          </span>
        </template>
        <span v-else class="text-sm text-muted-foreground">
          Cliquez sur une zone de la page pour la modifier.
        </span>
      </div>
      <div v-if="current?.draft.entry" class="grid gap-2">
        <EntryActions :space="slug" :type="current.type" :draft="current.draft" />
      </div>
      <p v-if="addError" role="alert" class="text-sm text-destructive">{{ addError }}</p>
    </header>

    <div
      class="grid min-h-0"
      :class="
        panelOpen && current ? 'grid-cols-[minmax(0,1fr)_25rem]' : 'grid-cols-[minmax(0,1fr)]'
      "
    >
      <div class="relative min-h-0">
        <iframe
          ref="frameEl"
          :src="src"
          title="Le site, en mode édition"
          class="size-full border-0 bg-white"
          @load="frame.loading()"
        />
        <div
          v-if="frame.state.value !== 'ready'"
          class="absolute inset-0 grid place-content-center gap-3 bg-background p-6 text-center"
        >
          <p v-if="frame.state.value === 'loading'" class="text-muted-foreground">
            Ouverture du site…
          </p>
          <template v-else>
            <p role="alert" class="max-w-md">
              Le site ne répond pas en mode édition. Il n’est peut-être pas prêt, ou il refuse
              d’être affiché dans le dashboard.
            </p>
            <div class="flex justify-center gap-2">
              <Button variant="outline" @click="frame.retry()">Réessayer</Button>
              <Button v-if="isSuperAdmin" variant="outline" as-child>
                <RouterLink :to="`/espaces/${slug}/reglages#integration`">
                  <Settings aria-hidden="true" />Réglages › Intégration
                </RouterLink>
              </Button>
            </div>
          </template>
        </div>
      </div>
      <VisualPanel
        v-if="panelOpen && current?.draft.entry"
        v-model:data="current.draft.data"
        v-model:slug="current.draft.slug"
        :type="current.type"
        :draft="current.draft"
        :path="panelPath"
        :locale="locale"
        @close="panelOpen = false"
      />
    </div>
  </div>
</template>
