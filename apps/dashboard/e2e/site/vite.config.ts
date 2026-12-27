import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const client = (file: string) =>
  fileURLToPath(new URL(`../../../../packages/client/src/${file}`, import.meta.url))

// Faux site des tests de bout en bout de l'édition visuelle (V5), sur sa propre origine. Il
// utilise les sources du paquet client, comme le portfolio en utilise la version publiée.
export default defineConfig({
  // CSP stricte, celle du portfolio (docker/nginx.conf) : pas de balise <style> ni de script en ligne,
  // attributs style permis (`style-src-attr 'unsafe-inline'`). Le mode édition doit s'y plier.
  server: {
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; " +
        "img-src 'self' http://localhost:3100; connect-src 'self' ws://localhost:5175; " +
        'frame-ancestors http://localhost:5174',
    },
  },
  resolve: {
    alias: [
      { find: '@dashility/client/edit', replacement: client('edit.ts') },
      { find: '@dashility/client', replacement: client('index.ts') },
    ],
  },
})
