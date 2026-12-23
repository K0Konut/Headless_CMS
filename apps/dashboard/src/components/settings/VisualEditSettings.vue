<script setup lang="ts">
import { MousePointerClick } from '@lucide/vue'
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import CopyField from '@/components/CopyField.vue'
import FormError from '@/components/FormError.vue'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import type { SpaceDetail } from '@/lib/spaces'
import { visualEditLink } from '@/lib/visual'
import { useSessionStore } from '@/stores/session'

/** Édition visuelle (document UX, « Réglages › Intégration (ajout V5) ») : désactivée par
 *  défaut, le super-admin l'active quand le site gère le mode édition. */
const props = defineProps<{ space: SpaceDetail }>()
const emit = defineEmits<{ updated: [SpaceDetail] }>()
const session = useSessionStore()
const dashboardOrigin = location.origin

/** Extrait d'installation du mode édition (architecture, « Ce que le site doit faire »). */
const snippet = `import { isEditMode } from '@dashility/client'

if (isEditMode()) {
  const { startEdit } = await import('@dashility/client/edit')
  const edit = await startEdit({ dashboard: '${dashboardOrigin}' })
  // edit.content('projets', 'fr') : les brouillons, au lieu du contenu publié.
  // edit.onChange(() => …) : relire et re-rendre après chaque enregistrement.
}
// Zones : data-dashility-entry="<id>", data-dashility-field="<champ>",
// data-dashility-add="<type>", data-dashility-page="<id>".`

const error = ref('')
const pending = ref(false)

async function toggle(event: Event) {
  const visualEdit = (event.target as HTMLInputElement).checked
  error.value = ''
  pending.value = true
  try {
    const updated = await api<SpaceDetail>(`/spaces/${encodeURIComponent(props.space.slug)}`, {
      method: 'PATCH',
      body: { visualEdit },
    })
    emit('updated', updated)
    // La barre latérale, la liste et l'éditeur lisent le réglage dans la session.
    await session.load().catch(() => {})
  } catch (err) {
    error.value = errorMessage(err)
    ;(event.target as HTMLInputElement).checked = !visualEdit
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="grid grid-cols-1 gap-3">
    <p class="text-sm font-medium">Édition visuelle</p>
    <label class="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        class="mt-0.5 size-4 accent-primary"
        :checked="space.visualEdit"
        :disabled="pending"
        aria-describedby="visual-edit-hint"
        @change="toggle"
      />
      <span>Le site gère l’édition visuelle</span>
    </label>
    <p id="visual-edit-hint" class="text-sm text-muted-foreground">
      Le site doit utiliser le package client en mode édition (<code class="rounded bg-muted px-1"
        >@dashility/client/edit</code
      >) et autoriser <code class="rounded bg-muted px-1">frame-ancestors</code> pour
      {{ dashboardOrigin }}. Les pages s’ouvrent à l’adresse du site, {{ space.siteUrl }}.
    </p>
    <CopyField :value="snippet" label="Extrait du mode édition" multiline />
    <FormError :message="error" />
    <div v-if="space.visualEdit">
      <Button variant="outline" as-child>
        <RouterLink :to="visualEditLink(space.slug)">
          <MousePointerClick aria-hidden="true" />Tester
        </RouterLink>
      </Button>
    </div>
  </div>
</template>
