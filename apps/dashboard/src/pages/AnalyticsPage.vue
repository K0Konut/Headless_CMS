<script setup lang="ts">
import { Download } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import DailySection from '@/components/analytics/DailySection.vue'
import FeaturedSection from '@/components/analytics/FeaturedSection.vue'
import LivePanel from '@/components/analytics/LivePanel.vue'
import PagesTable from '@/components/analytics/PagesTable.vue'
import PeriodPicker from '@/components/analytics/PeriodPicker.vue'
import ReferrersTable from '@/components/analytics/ReferrersTable.vue'
import StatTile from '@/components/analytics/StatTile.vue'
import FormError from '@/components/FormError.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import type { Summary } from '@/lib/analytics'
import { formatChange, formatDay, formatNumber, formatShare } from '@/lib/format'
import { periodFromQuery, today } from '@/lib/period'
import { useSessionStore } from '@/stores/session'

const route = useRoute()
const session = useSessionStore()

const slug = computed(() => String(route.params.espace))
const period = computed(() => periodFromQuery(route.query))
const query = computed(() => `from=${period.value.from}&to=${period.value.to}`)

const summary = ref<Summary | null>(null)
const loading = ref(true)
const error = ref('')

let latest = 0
/** Seule la dernière requête lancée s'affiche : une réponse lente arrivée en retard
 *  (ancienne période, autre espace) est ignorée. */
async function load() {
  const request = ++latest
  loading.value = true
  error.value = ''
  try {
    const result = await api<Summary>(
      `/spaces/${encodeURIComponent(slug.value)}/analytics?${query.value}`,
    )
    if (request === latest) summary.value = result
  } catch {
    if (request === latest) error.value = 'Les statistiques n’ont pas pu être chargées.'
  } finally {
    if (request === latest) loading.value = false
  }
}
watch([slug, query], load, { immediate: true })

/** Un événement en direct met à jour la période si elle inclut aujourd'hui (et remplace l'état
 *  vide au premier événement). Au plus un rechargement toutes les 2 s pendant un afflux. */
let refresh: ReturnType<typeof setTimeout> | undefined
function onLiveEvent() {
  if (refresh || period.value.to !== today()) return
  refresh = setTimeout(() => {
    refresh = undefined
    void load()
  }, 2000)
}
onBeforeUnmount(() => clearTimeout(refresh))

const empty = computed(
  () => summary.value && summary.value.totals.views + summary.value.totals.cvs === 0,
)
/** Indicateurs et leur évolution par rapport à la période précédente, quand elle est conservée. */
const tiles = computed(() => {
  if (!summary.value) return []
  const { totals, previous: prev } = summary.value
  // Arrondi comme à l'affichage : l'écart doit tomber juste entre les deux taux montrés.
  const rate = (c: { views: number; cvs: number }) =>
    c.views ? Math.round((c.cvs / c.views) * 1000) / 10 : null
  const now = rate(totals)
  const before = prev && rate(prev)
  const counts = (
    [
      ['views', 'Vues', 'var(--series-views)'],
      ['cvs', 'CV téléchargés', 'var(--series-cvs)'],
    ] as const
  ).map(([key, label, color]) => ({
    label,
    color,
    value: formatNumber(totals[key]),
    change: prev && formatChange(totals[key], prev[key], '%'),
    before: prev && `${formatNumber(prev[key])} avant`,
  }))
  return [
    ...counts,
    {
      label: 'Taux de conversion',
      value: formatShare(totals.cvs, totals.views),
      change: now !== null && before != null ? formatChange(now, before, 'pt') : null,
      before: prev?.views ? `${formatShare(prev.cvs, prev.views)} avant` : null,
    },
  ]
})

/** La période précédente a la même durée que la période choisie. */
const comparedTo = computed(() => {
  const prev = summary.value?.previous
  if (!prev) return ''
  const days = summary.value!.daily.length
  return days === 1
    ? `Comparé au jour précédent (${formatDay(prev.from)})`
    : `Comparé aux ${days} jours précédents (${formatDay(prev.from)} – ${formatDay(prev.to)})`
})

const TABS = [
  ['', 'Vue d’ensemble'],
  ['pages', 'Pages'],
  ['provenances', 'Provenances'],
  ['temps-reel', 'Temps réel'],
  ['mise-en-avant', 'Mise en avant'],
] as const
const tab = computed(() => String(route.params.onglet ?? ''))
/** Le temps réel (30 min) et la mise en avant (6 mois) ont leur propre fenêtre. */
const usesPeriod = computed(() => !['temps-reel', 'mise-en-avant'].includes(tab.value))

const exportUrl = computed(
  () => `/api/spaces/${encodeURIComponent(slug.value)}/analytics/export.csv?${query.value}`,
)
</script>

<template>
  <div class="grid gap-5">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <h1 class="text-2xl font-semibold tracking-tight">Analytics</h1>
      <!-- Masqué sans être retiré : le titre et les onglets ne bougent pas d'un onglet à l'autre. -->
      <div class="flex flex-wrap items-end gap-2" :class="!usesPeriod && 'invisible max-sm:hidden'">
        <PeriodPicker :period="period" />
        <Button as-child variant="outline">
          <a :href="exportUrl" download><Download aria-hidden="true" />Exporter en CSV</a>
        </Button>
      </div>
    </div>

    <!-- La bordure est hors de la zone qui défile, pour que le soulignement de l'onglet la recouvre. -->
    <div class="min-w-0 border-b">
      <nav aria-label="Sections d’Analytics" class="-mb-px flex gap-1 overflow-x-auto">
        <RouterLink
          v-for="[value, label] in TABS"
          :key="value"
          :to="{ name: 'analytics', params: { espace: slug, onglet: value }, query: route.query }"
          class="shrink-0 border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-primary aria-[current=page]:text-foreground"
          >{{ label }}</RouterLink
        >
      </nav>
    </div>

    <!-- Toujours monté : la connexion vit sur tous les onglets et met à jour les chiffres. -->
    <LivePanel v-show="tab === 'temps-reel'" :slug="slug" @event="onLiveEvent" />

    <FeaturedSection
      v-if="tab === 'mise-en-avant'"
      :slug="slug"
      :is-super-admin="!!session.me?.user.isSuperAdmin"
    />

    <template v-else-if="usesPeriod">
      <div v-if="error" class="grid justify-items-start gap-3">
        <FormError :message="error" />
        <Button variant="outline" @click="load">Réessayer</Button>
      </div>

      <template v-else-if="loading && !summary">
        <div v-if="!tab" class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Skeleton v-for="i in 3" :key="i" class="h-28 last:col-span-2 sm:last:col-span-1" />
        </div>
        <Skeleton class="h-80" />
      </template>

      <div
        v-else-if="summary && !summary.hasEvents"
        class="rounded-lg border border-dashed bg-card p-6"
      >
        <h2 class="font-semibold">Aucune donnée pour l’instant</h2>
        <p v-if="session.me?.user.isSuperAdmin" class="mt-1 text-sm text-muted-foreground">
          Installez le script de collecte sur le site depuis
          <RouterLink
            :to="`/espaces/${slug}/reglages#integration`"
            class="underline underline-offset-4"
          >
            Réglages › Intégration</RouterLink
          >. Les statistiques apparaîtront ici dès la première visite.
        </p>
        <p v-else class="mt-1 text-sm text-muted-foreground">
          Le script de collecte n’est pas encore installé sur le site. Les statistiques apparaîtront
          ici dès la première visite.
        </p>
      </div>

      <template v-else-if="summary">
        <template v-if="!tab">
          <p v-if="comparedTo" class="-mt-1 text-sm text-muted-foreground">{{ comparedTo }}</p>
          <dl class="grid grid-cols-2 gap-3 sm:grid-cols-3" :aria-busy="loading">
            <StatTile
              v-for="tile in tiles"
              :key="tile.label"
              v-bind="tile"
              class="last:col-span-2 sm:last:col-span-1"
            />
          </dl>
        </template>
        <p v-if="empty" class="rounded-lg border border-dashed bg-card p-6 text-muted-foreground">
          Aucune visite sur cette période.
        </p>
        <DailySection v-else-if="!tab" :daily="summary.daily" />
        <PagesTable v-else-if="tab === 'pages'" :pages="summary.pages" />
        <ReferrersTable v-else :referrers="summary.referrers" />
      </template>
    </template>
  </div>
</template>
