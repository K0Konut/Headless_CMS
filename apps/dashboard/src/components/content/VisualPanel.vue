<script setup lang="ts">
import { type EntryData, type Field, type Locale, fieldAt } from '@dashility/shared'
import { X } from '@lucide/vue'
import { computed, nextTick, provide, toRef, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { EntryDraft } from '@/composables/useEntryDraft'
import { type ContentType, FROZEN, READONLY_KEY } from '@/lib/content'
import FieldRows from './FieldRows.vue'

/** Panneau latéral de l'écran « Sur le site » (document UX, « L'écran » et « Sur la page ») :
 *  le champ cliqué, puis les autres champs de l'entrée. Même saisie que le formulaire. */
const props = defineProps<{
  type: ContentType
  draft: EntryDraft
  /** Chemin du champ cliqué (`visuel`, `etapes.0.nom`) ; vide : « Autres champs ». */
  path: string
  locale: Locale
}>()
const emit = defineEmits<{ close: [] }>()
// Les valeurs et l'identifiant du brouillon, liés par le parent (`v-model:data`, `v-model:slug`).
const data = defineModel<EntryData>('data', { required: true })
const slug = defineModel<string>('slug', { required: true })

provide(READONLY_KEY, toRef(props.draft, 'scheduled'))

/** Le champ de premier niveau du chemin : un groupe s'ouvre en entier, sur l'élément cliqué. */
const field = computed<Field | null>(() => {
  const top = props.path.split('.')[0]
  return (top && fieldAt(props.type.fields, top)) || null
})
const others = computed(() => props.type.fields.filter((f) => f !== field.value))
const name = computed(() =>
  props.type.kind === 'collection' ? props.draft.title || 'Sans titre' : props.type.name,
)

/** Focus sur la saisie du chemin, sinon sur son parent, comme dans l'éditeur. */
async function focus() {
  await nextTick()
  const parts = [...props.path.split('.'), props.locale]
  while (parts.length) {
    const el = document.getElementById(['panel', ...parts].join('-'))
    if (el) return el.focus()
    parts.pop()
  }
}
watch(() => [props.path, props.draft.entry?.id], focus, { immediate: true })
</script>

<template>
  <aside
    aria-labelledby="panel-title"
    class="grid content-start gap-4 overflow-y-auto border-l bg-background p-4"
    @keydown.esc="emit('close')"
  >
    <div class="flex items-start justify-between gap-2">
      <h2 id="panel-title" class="font-semibold">{{ name }}</h2>
      <Button variant="ghost" size="icon" aria-label="Fermer le panneau" @click="emit('close')">
        <X aria-hidden="true" />
      </Button>
    </div>
    <fieldset v-if="field" :disabled="draft.scheduled" :class="['min-w-0', FROZEN]">
      <legend class="sr-only">{{ field.label }}</legend>
      <FieldRows
        v-model="data"
        :fields="[field]"
        id-prefix="panel"
        :lang="locale"
        :errors="draft.errors"
      />
    </fieldset>
    <details :open="!field" class="grid gap-3">
      <summary class="cursor-pointer text-sm font-medium">Autres champs</summary>
      <fieldset :disabled="draft.scheduled" :class="['mt-3 grid min-w-0 gap-4', FROZEN]">
        <legend class="sr-only">Autres champs</legend>
        <div v-if="type.kind === 'collection'" class="grid gap-1.5">
          <Label for="panel-slug">Identifiant d’URL</Label>
          <Input id="panel-slug" v-model="slug" class="font-mono" />
          <p v-if="draft.slugError" class="text-sm text-destructive">{{ draft.slugError }}</p>
        </div>
        <FieldRows
          v-model="data"
          :fields="others"
          id-prefix="panel"
          :lang="locale"
          :errors="draft.errors"
        />
      </fieldset>
    </details>
  </aside>
</template>
