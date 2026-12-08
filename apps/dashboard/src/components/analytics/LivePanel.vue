<script setup lang="ts">
import { Pause, Play } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import type { LiveEvent } from '@/lib/analytics'
import { formatNumber, formatTime } from '@/lib/format'

const props = defineProps<{ slug: string }>()
const emit = defineEmits<{ event: [LiveEvent] }>()

const WINDOW_MS = 30 * 60_000
const keyOf = (e: LiveEvent) => `${e.at}|${e.kind}|${e.path}`

/** Horodatages ISO des vues de la fenêtre ; un ensemble dédoublonne l'état initial et le direct. */
const viewTimes = ref(new Set<string>())
const recent = ref<LiveEvent[]>([])
const status = ref<'connecting' | 'open' | 'reconnecting' | 'closed' | 'paused'>('connecting')
const views = computed(() => viewTimes.value.size)
const kindLabel = (e: LiveEvent) => (e.kind === 'cv' ? 'CV' : 'Vue')
let source: EventSource | undefined

/** Retire les vues sorties de la fenêtre : elle glisse aussi sans nouvel événement. */
function prune() {
  const since = Date.now() - WINDOW_MS
  for (const at of viewTimes.value) if (Date.parse(at) <= since) viewTimes.value.delete(at)
}
const tick = setInterval(prune, 30_000)

/** Ajoute des événements à la liste, sans doublon, du plus récent au plus ancien. */
function addRecent(events: LiveEvent[]) {
  const byKey = new Map([...events, ...recent.value].map((e) => [keyOf(e), e]))
  recent.value = [...byKey.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20)
}

function connect() {
  source?.close()
  status.value = 'connecting'
  recent.value = []
  viewTimes.value.clear()
  source = new EventSource(`/api/spaces/${encodeURIComponent(props.slug)}/analytics/live`)
  source.addEventListener('open', () => (status.value = 'open'))
  source.addEventListener('error', () => {
    if (source?.readyState !== EventSource.CLOSED) return void (status.value = 'reconnecting')
    // Abandon définitif (session expirée, accès retiré) : api() renvoie à la connexion si besoin.
    status.value = 'closed'
    void api('/auth/me').catch(() => {})
  })
  // L'état initial peut arriver après des événements en direct : on fusionne, sans écraser.
  source.addEventListener('snapshot', (e) => {
    const data = JSON.parse(e.data) as { viewTimes: string[]; recent: LiveEvent[] }
    for (const at of data.viewTimes) viewTimes.value.add(at)
    addRecent(data.recent)
    prune()
    status.value = 'open'
  })
  source.addEventListener('event', (e) => {
    const event = JSON.parse(e.data) as LiveEvent
    if (event.kind === 'view') viewTimes.value.add(event.at)
    addRecent([event])
    emit('event', event)
  })
}

/** Pause (WCAG 2.2.2) : la connexion est fermée, puis rouverte avec un état à jour. */
function toggle() {
  if (status.value === 'paused' || status.value === 'closed') return connect()
  source?.close()
  status.value = 'paused'
}

watch(() => props.slug, connect, { immediate: true })
onBeforeUnmount(() => {
  source?.close()
  clearInterval(tick)
})
</script>

<template>
  <!-- Case du bento : sur grand écran, elle prend la hauteur de sa rangée et le flux défile. -->
  <section
    aria-labelledby="live-title"
    class="flex flex-col overflow-hidden rounded-lg border bg-card xl:h-0 xl:min-h-[max(100%,18rem)]"
  >
    <div class="flex min-h-12 flex-wrap items-center gap-x-2 border-b py-2 pr-2 pl-4">
      <span
        class="size-2 shrink-0 rounded-full"
        :class="
          status === 'open'
            ? 'bg-status-published ring-3 ring-status-published-tint'
            : 'bg-muted-foreground'
        "
        aria-hidden="true"
      />
      <h2 id="live-title" class="font-semibold">Temps réel</h2>
      <Badge v-if="status === 'reconnecting'" variant="secondary">Reconnexion…</Badge>
      <Badge v-else-if="status === 'closed'" variant="secondary">Interrompu</Badge>
      <Button
        variant="ghost"
        size="icon"
        class="ml-auto"
        :aria-label="
          status === 'paused' || status === 'closed'
            ? 'Reprendre le temps réel'
            : 'Mettre le temps réel en pause'
        "
        :aria-pressed="status === 'paused'"
        @click="toggle"
      >
        <component
          :is="status === 'paused' || status === 'closed' ? Play : Pause"
          aria-hidden="true"
        />
      </Button>
    </div>
    <p class="px-4 py-3 text-sm text-muted-foreground">
      <strong class="block text-3xl font-semibold tracking-tight text-foreground tabular-nums">{{
        formatNumber(views)
      }}</strong>
      {{ views > 1 ? 'vues' : 'vue' }} sur les 30 dernières minutes
    </p>
    <!-- Flux non annoncé par les lecteurs d'écran : il les saturerait. -->
    <ol
      v-if="recent.length"
      class="max-h-64 min-h-0 flex-1 overflow-y-auto border-t text-sm xl:max-h-none"
    >
      <li
        v-for="event in recent"
        :key="keyOf(event)"
        class="grid gap-0.5 border-t px-4 py-2 first:border-t-0"
      >
        <span class="truncate" :title="event.path">{{ event.path }}</span>
        <span class="flex items-center gap-3 text-muted-foreground tabular-nums">
          {{ formatTime(event.at) }}
          <span class="inline-flex items-center gap-1.5">
            <span
              class="size-1.5 rounded-[2px]"
              :class="event.kind === 'cv' ? 'bg-series-cvs' : 'bg-series-views'"
              aria-hidden="true"
            />{{ kindLabel(event) }}
          </span>
        </span>
      </li>
    </ol>
    <p v-else class="border-t px-4 py-3 text-sm text-muted-foreground">Aucun événement récent.</p>
  </section>
</template>
