<script setup lang="ts">
import { FEATURED_MIN_VIEWS, FEATURED_PLACES, type Featuring, type Field } from '@dashility/shared'
import { computed } from 'vue'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** Mise en avant d'une collection (document UX, « Structure : relier un type aux pages du
 *  site ») : le forçage. Les vues sont reliées aux entrées par les adresses des pages du type
 *  (`PagePathsSettings`), sans lesquelles l'API refuse la mise en avant. */
const featuring = defineModel<Featuring | null>({ required: true })
const props = defineProps<{ fields: Field[]; hasPaths: boolean }>()

const booleans = computed(() => props.fields.filter((f) => f.type === 'boolean'))
const NONE = '__aucun'

// Décocher puis recocher retrouve les réglages d'avant.
let previous: Featuring | null = null
const enabled = computed({
  get: () => !!featuring.value,
  set: (on: boolean) => {
    if (!on) previous = featuring.value
    featuring.value = on ? (previous ?? {}) : null
  },
})
const force = computed({
  get: () => featuring.value?.forceField ?? NONE,
  set: (key: string) => {
    if (key === NONE) delete featuring.value!.forceField
    else featuring.value!.forceField = key
  },
})
</script>

<template>
  <section class="grid gap-3" aria-labelledby="featuring-title">
    <h2 id="featuring-title" class="font-semibold">Mise en avant</h2>
    <label class="flex items-start gap-2 text-sm">
      <input v-model="enabled" type="checkbox" class="mt-0.5 size-4 accent-primary" />
      <span>
        Mettre en avant les entrées les plus efficaces ({{ FEATURED_PLACES }} places) : celles dont
        la page fait le plus télécharger le CV, sur 6 mois, à partir de
        {{ FEATURED_MIN_VIEWS }} vues.
      </span>
    </label>
    <div v-if="featuring" class="grid gap-3 sm:pl-6">
      <p v-if="!hasPaths" class="text-sm text-destructive">
        Renseignez les pages sur le site ci-dessus : la mise en avant y compte les vues.
      </p>
      <div class="grid max-w-72 gap-1.5">
        <Label for="featuring-force">Toujours mis en avant si coché</Label>
        <Select v-model="force">
          <SelectTrigger id="featuring-force" class="w-full" aria-describedby="featuring-force-hint"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent>
            <SelectItem :value="NONE">Aucun</SelectItem>
            <SelectItem v-for="f in booleans" :key="f.key" :value="f.key">{{ f.label }}</SelectItem>
          </SelectContent>
        </Select>
        <p id="featuring-force-hint" class="text-sm text-muted-foreground">
          {{
            booleans.length
              ? 'Une entrée cochée prend une place avant le classement.'
              : 'Ajoutez un champ « oui / non » pour pouvoir forcer une entrée.'
          }}
        </p>
      </div>
    </div>
  </section>
</template>
