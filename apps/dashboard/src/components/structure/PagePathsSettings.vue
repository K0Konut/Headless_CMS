<script setup lang="ts">
import type { PagePaths } from '@dashility/shared'
import { computed } from 'vue'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Adresses des pages d'une collection sur le site (document UX, « Structure : adresse des
 *  pages ») : la mise en avant y relie les vues, l'édition visuelle y ouvre une entrée. Deux
 *  champs vides : pas d'adresse (null). */
const paths = defineModel<PagePaths | null>({ required: true })

const update = (fr: string, en: string) =>
  (paths.value = fr || en ? { fr, ...(en && { en }) } : null)
const fr = computed({
  get: () => paths.value?.fr ?? '',
  set: (fr: string) => update(fr, en.value),
})
// L'anglais est facultatif : vide, il n'est pas envoyé.
const en = computed({
  get: () => paths.value?.en ?? '',
  set: (en: string) => update(fr.value, en),
})
</script>

<template>
  <section class="grid gap-3" aria-labelledby="paths-title">
    <h2 id="paths-title" class="font-semibold">Pages sur le site</h2>
    <div class="flex flex-wrap gap-x-4 gap-y-3">
      <div class="grid w-full max-w-72 gap-1.5">
        <Label for="paths-fr">Pages sur le site (français)</Label>
        <Input
          id="paths-fr"
          v-model.trim="fr"
          class="font-mono"
          placeholder="/fr/projets/{slug}"
          aria-describedby="paths-hint"
        />
      </div>
      <div class="grid w-full max-w-72 gap-1.5">
        <Label for="paths-en">Pages sur le site (anglais, facultatif)</Label>
        <Input
          id="paths-en"
          v-model.trim="en"
          class="font-mono"
          placeholder="/en/projects/{slug}"
          aria-describedby="paths-hint"
        />
      </div>
    </div>
    <p id="paths-hint" class="text-sm text-muted-foreground">
      <code class="rounded bg-muted px-1">{slug}</code> est remplacé par l’identifiant d’URL de
      chaque entrée. Sert à la mise en avant, qui y compte les vues, et à l’édition sur le site.
    </p>
  </section>
</template>
