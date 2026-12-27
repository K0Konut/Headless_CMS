<script setup lang="ts">
import {
  CalendarClock,
  MousePointerClick,
  Ellipsis,
  ExternalLink,
  History,
  Link,
  Settings,
  Trash2,
  Undo2,
} from '@lucide/vue'
import { RouterLink } from 'vue-router'
import CopyField from '@/components/CopyField.vue'
import FormError from '@/components/FormError.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { EntryDraft } from '@/composables/useEntryDraft'
import type { ContentType } from '@/lib/content'
import { formatLongDateTime, formatShortDateTime } from '@/lib/format'
import HistoryPanel from './HistoryPanel.vue'
import SchedulePanel from './SchedulePanel.vue'

/** Actions et messages d'une entrée (document UX, « Éditeur d'entrée ») : version ouverte,
 *  boutons, programmation, historique, erreurs de sauvegarde. Partagé par l'éditeur et l'écran
 *  « Sur le site » (V5). */
defineProps<{
  space: string
  type: ContentType
  draft: EntryDraft
  /** « Éditer sur le site » (V5) : l'écran ouvert sur la page de l'entrée. */
  visualLink?: string | null
}>()
</script>

<template>
  <div
    v-if="draft.viewing"
    class="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm"
  >
    <p class="mr-auto">
      <strong>Version {{ draft.viewing.number }}</strong> · publiée le
      {{ formatShortDateTime(draft.viewing.publishedAt)
      }}<template v-if="draft.viewing.scheduled"> (publication programmée)</template
      ><template v-else-if="draft.viewing.publishedBy">
        par {{ draft.viewing.publishedBy }}</template
      >. Lecture seule.
    </p>
    <Button v-if="!draft.scheduled" size="sm" :disabled="draft.busy" @click="draft.restoreVersion">
      Restaurer cette version
    </Button>
    <Button size="sm" variant="outline" :disabled="draft.busy" @click="draft.closeVersion">
      Fermer
    </Button>
  </div>
  <div v-else class="flex flex-wrap items-center gap-2">
    <Button
      v-if="draft.previewUrl"
      variant="outline"
      :disabled="draft.busy"
      @click="draft.openPreview"
    >
      <ExternalLink aria-hidden="true" />Prévisualiser<span class="sr-only"> (nouvel onglet)</span>
    </Button>
    <Button v-if="visualLink" variant="outline" as-child>
      <RouterLink :to="visualLink"
        ><MousePointerClick aria-hidden="true" />Éditer sur le site</RouterLink
      >
    </Button>
    <template v-if="draft.status === 'modified'">
      <Button
        v-if="!draft.scheduled"
        variant="outline"
        :disabled="draft.busy"
        @click="draft.discard"
      >
        <Undo2 aria-hidden="true" />Annuler les modifications
      </Button>
      <Button :disabled="draft.busy" @click="draft.publish">Publier les modifications</Button>
    </template>
    <Button v-else-if="draft.status === 'draft'" :disabled="draft.busy" @click="draft.publish">
      Publier
    </Button>
    <Button
      v-if="draft.status !== 'published' && !draft.scheduled"
      variant="outline"
      :disabled="draft.busy"
      :aria-expanded="draft.panelOpen"
      @click="draft.openSchedule(!draft.panelOpen)"
    >
      <CalendarClock aria-hidden="true" />Programmer…
    </Button>
    <Button
      v-if="draft.entry?.publishedAt"
      variant="outline"
      :disabled="draft.busy"
      @click="draft.openHistory(true)"
    >
      <History aria-hidden="true" />Historique
    </Button>
    <DropdownMenu v-if="draft.hasMenu">
      <DropdownMenuTrigger as-child>
        <Button variant="outline" size="icon" :disabled="draft.busy" aria-label="Autres actions">
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem v-if="draft.previewUrl" @select="draft.copyPreview">
          <Link aria-hidden="true" />Copier le lien d’aperçu
        </DropdownMenuItem>
        <DropdownMenuItem v-else-if="draft.isSuperAdmin" as-child>
          <RouterLink :to="`/espaces/${space}/reglages#integration`">
            <Settings aria-hidden="true" />Configurer la prévisualisation
          </RouterLink>
        </DropdownMenuItem>
        <DropdownMenuItem
          v-if="draft.status !== 'draft' && !draft.scheduled"
          @select="draft.unpublish"
        >
          <Undo2 aria-hidden="true" />Dépublier
        </DropdownMenuItem>
        <DropdownMenuItem v-if="draft.isCollection" variant="destructive" @select="draft.remove">
          <Trash2 aria-hidden="true" />Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
  <SchedulePanel
    v-if="draft.panelOpen"
    :initial="draft.entry?.scheduledAt ?? null"
    :busy="draft.busy"
    @submit="draft.scheduleAt"
    @cancel="draft.openSchedule(false)"
  />
  <div
    v-if="draft.scheduled && !draft.panelOpen"
    class="grid gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm"
  >
    <p class="flex items-start gap-2">
      <CalendarClock aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
      <span>
        Publication programmée le
        <strong>{{ formatLongDateTime(draft.entry!.scheduledAt!) }}</strong> (heure de Paris). Les
        champs sont en lecture seule.
      </span>
    </p>
    <div class="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" :disabled="draft.busy" @click="draft.openSchedule(true)">
        Changer la date
      </Button>
      <Button size="sm" variant="outline" :disabled="draft.busy" @click="draft.unschedule()">
        Annuler la programmation
      </Button>
      <Button size="sm" variant="outline" :disabled="draft.busy" @click="draft.editEntry">
        Modifier l’entrée
      </Button>
    </div>
  </div>
  <div
    v-else-if="draft.outcome"
    class="flex flex-wrap items-center gap-3 rounded-lg border p-4 text-sm"
    :class="draft.outcome.error ? 'border-destructive/50 text-destructive' : ''"
  >
    <span>{{ draft.outcome.text }}</span>
    <Button
      v-if="draft.outcome.again"
      size="sm"
      variant="outline"
      :disabled="draft.busy"
      @click="draft.openSchedule(true)"
    >
      Programmer à nouveau
    </Button>
  </div>
  <p v-if="draft.showRestored" class="text-sm">{{ draft.announcement }}</p>
  <p role="status" class="sr-only">{{ draft.announcement }}</p>
  <FormError :message="draft.actionError" />
  <div v-if="draft.preview.message || draft.preview.fallback" class="grid max-w-xl gap-2">
    <p role="status" class="text-sm text-muted-foreground">{{ draft.preview.message }}</p>
    <CopyField
      v-if="draft.preview.fallback"
      :value="draft.preview.fallback"
      label="Lien d’aperçu"
    />
  </div>
  <!-- Seuls les échecs sont annoncés (Alert porte role="alert") : une annonce à chaque frappe
     saturerait les lecteurs d'écran. -->
  <Alert v-if="draft.state === 'error'" variant="destructive">
    <AlertDescription class="flex flex-wrap items-center gap-3">
      Non enregistré : {{ draft.saveError }}
      <Button size="sm" variant="outline" @click="draft.save">Réessayer</Button>
    </AlertDescription>
  </Alert>
  <Alert v-else-if="draft.state === 'conflict'" variant="destructive">
    <AlertDescription class="flex flex-wrap items-center gap-3">
      Cette entrée a été modifiée ailleurs (un autre onglet ou un autre membre). Vos dernières
      modifications ne sont pas enregistrées.
      <Button size="sm" variant="outline" @click="draft.load">Recharger la dernière version</Button>
    </AlertDescription>
  </Alert>
  <HistoryPanel
    :open="draft.historyOpen"
    :base="draft.base"
    :title="draft.isCollection ? draft.title || 'Sans titre' : type.name"
    @update:open="draft.openHistory"
    @view="draft.viewVersion"
  />
</template>
