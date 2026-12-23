import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const client = (file: string) =>
  fileURLToPath(new URL(`../../../../packages/client/src/${file}`, import.meta.url))

// Faux site des tests de bout en bout de l'édition visuelle (V5), sur sa propre origine. Il
// utilise les sources du paquet client, comme le portfolio en utilise la version publiée.
export default defineConfig({
  resolve: {
    alias: [
      { find: '@dashility/client/edit', replacement: client('edit.ts') },
      { find: '@dashility/client', replacement: client('index.ts') },
    ],
  },
})
