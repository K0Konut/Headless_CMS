<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { computed, nextTick, provide, ref, toRef } from 'vue'
import { RouterLink, onBeforeRouteLeave, onBeforeRouteUpdate, useRouter } from 'vue-router'
import FormError from '@/components/FormError.vue'
import { useEntryDraft } from '@/composables/useEntryDraft'
import { entryPage, visualEditLink } from '@/lib/visual'
import { useSessionStore } from '@/stores/session'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { type ContentType, FROZEN, READONLY_KEY } from '@/lib/content'
import FieldRows from './FieldRows.vue'
import VersionView from './VersionView.vue'
import DeployStatus from './DeployStatus.vue'
import EntryActions from './EntryActions.vue'
import StatusBadges from './StatusBadges.vue'

const props = defineProps<{ space: string; type: ContentType; entryId: string }>()
const router = useRouter()

const draft = useEntryDraft(props, {
  onIssue: (path) => void focusPath(path),
  onDeleted: () => router.push(`/espaces/${props.space}/contenu/${props.type.slug}`),
})
const slugIssue = computed(() => draft.errors.slug)

const session = useSessionStore()
/** « Éditer sur le site » (V5) : la page de l'entrée, si l'édition visuelle est activée et que
 *  le site a une adresse pour elle. */
const visualLink = computed(() => {
  const space = session.spaces.find((s) => s.slug === props.space)
  if (!space?.visualEdit || !draft.entry) return null
  const page = entryPage(props.type.paths, draft.entry, space.previewUrl)
  return page && visualEditLink(props.space, page)
})

/** Focus sur la saisie d'un chemin, sinon sur son parent (`duration.start` → `duration`,
 *  un groupe → son conteneur). */
async function focusPath(path: string) {
  // Le champ fautif peut être dans la langue masquée : on l'affiche.
  const errorLang = path.split('.').find((part) => part === 'fr' || part === 'en')
  if (errorLang && lang.value !== 'both' && lang.value !== errorLang) view.value = errorLang
  await nextTick()
  const parts = path.split('.')
  while (parts.length) {
    const el = document.getElementById(['entry', ...parts].join('-'))
    if (el) return el.focus()
    parts.pop()
  }
}

/** Langues affichées : les deux côte à côte, ou une seule pour avoir la place d'écrire.
 *  Sous 768 px, les deux colonnes ne tiennent pas : « côte à côte » affiche le français. */
const view = ref<'both' | 'fr' | 'en'>('both')
const isMobile = useMediaQuery('(max-width: 767px)')
const lang = computed(() => (isMobile.value && view.value === 'both' ? 'fr' : view.value))
const views = computed(() =>
  isMobile.value ? (['fr', 'en'] as const) : (['both', 'fr', 'en'] as const),
)
const VIEW_NAMES = { both: 'Côte à côte', fr: 'Français', en: 'English' }

// On ne quitte pas l'éditeur avec une saisie non enregistrée : retour à la liste (même route,
// autre paramètre) comme départ vers un autre écran.
onBeforeRouteLeave(draft.confirmLeave)
onBeforeRouteUpdate(draft.confirmLeave)

// Programmée : lecture seule des champs.
provide(READONLY_KEY, toRef(draft, 'scheduled'))
</script>

<template>
  <FormError v-if="draft.loadError" :message="draft.loadError" />
  <Skeleton v-else-if="!draft.entry" class="h-64" />
  <div v-else class="grid gap-6">
    <header class="grid gap-3">
      <RouterLink
        v-if="draft.isCollection"
        :to="`/espaces/${space}/contenu/${type.slug}`"
        class="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" class="size-4" />{{ type.name }}
      </RouterLink>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 class="text-2xl font-semibold tracking-tight">
          {{ draft.isCollection ? draft.title || 'Sans titre' : type.name }}
        </h1>
        <StatusBadges
          :status="draft.status"
          :en-complete="draft.enComplete"
          :scheduled-at="draft.entry.scheduledAt"
        />
      </div>
      <p class="text-sm text-muted-foreground">
        <template v-if="draft.state === 'saving'">Enregistrement…</template>
        <template v-else-if="draft.state === 'saved' && !draft.pending"
          >Enregistré à {{ draft.savedAt }}</template
        >
        <template v-else-if="draft.state === 'saved'">Modifications en cours…</template>
      </p>
      <DeployStatus :space="space" :refresh-key="draft.deployRefresh" />
      <EntryActions :space="space" :type="type" :draft="draft" :visual-link="visualLink" />
    </header>

    <!-- Programmée : lecture seule. Le fieldset désactive tous ses contrôles ; ils restent lisibles. -->
    <fieldset
      v-if="draft.isCollection"
      :disabled="draft.scheduled || !!draft.viewing"
      :class="['grid max-w-md gap-1.5', FROZEN]"
    >
      <Label for="entry-slug">Identifiant d’URL</Label>
      <Input
        id="entry-slug"
        v-model="draft.slug"
        class="font-mono"
        :aria-invalid="draft.slugInvalid || !!draft.slugError || !!slugIssue || undefined"
        aria-describedby="entry-slug-hint entry-slug-error"
      />
      <p
        v-if="draft.slugInvalid || draft.slugError || slugIssue"
        id="entry-slug-error"
        class="text-sm text-destructive"
      >
        {{
          draft.slugInvalid
            ? 'Minuscules, chiffres et tirets uniquement.'
            : draft.slugError || slugIssue
        }}
      </p>
      <p id="entry-slug-hint" class="text-sm text-muted-foreground">
        {{
          draft.entry.published
            ? `En ligne : ${draft.entry.slug}. Un nouvel identifiant ne s’applique qu’à la publication, et casse alors les liens déjà partagés.`
            : draft.entry.publishedAt
              ? 'Figé depuis la première publication. Le changer casse les liens déjà partagés.'
              : 'Suit le titre français jusqu’à la première publication.'
        }}
      </p>
    </fieldset>

    <section aria-label="Champs" class="grid gap-2">
      <div class="flex gap-1" role="group" aria-label="Langue affichée">
        <Button
          v-for="v in views"
          :key="v"
          size="sm"
          :variant="lang === v ? 'default' : 'outline'"
          :aria-pressed="lang === v"
          :lang="v === 'en' ? 'en' : undefined"
          @click="view = v"
        >
          {{ VIEW_NAMES[v] }}
        </Button>
      </div>
      <div
        v-if="lang === 'both'"
        class="grid grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b pb-2 text-sm text-muted-foreground"
        aria-hidden="true"
      >
        <span />
        <span>Français</span>
        <span lang="en">English</span>
      </div>
      <p v-if="!type.fields.length" class="text-sm text-muted-foreground">
        Ce type n’a encore aucun champ.
      </p>
      <!-- Une version ouverte s'affiche à la place de la saisie, sans la modifier. -->
      <VersionView
        v-if="draft.viewing"
        :fields="type.fields"
        :data="draft.viewing.data"
        :number="draft.viewing.number"
        :lang="lang"
      />
      <fieldset v-else :disabled="draft.scheduled" :class="['min-w-0', FROZEN]">
        <legend class="sr-only">
          {{ draft.scheduled ? 'Champs (lecture seule : publication programmée)' : 'Champs' }}
        </legend>
        <FieldRows
          v-model="draft.data"
          :fields="type.fields"
          id-prefix="entry"
          :lang="lang"
          :errors="draft.errors"
        />
      </fieldset>
    </section>
  </div>
</template>
