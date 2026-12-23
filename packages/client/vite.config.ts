import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    // Deux entrées sans code commun : le script de collecte reste seul dans index.js (budget de
    // 2 Ko), le mode édition (V5) dans edit.js, que le site ne charge qu'en mode édition.
    lib: { entry: { index: 'src/index.ts', edit: 'src/edit.ts' }, formats: ['es'] },
    // Tiptap est une dépendance du paquet : le bundler du site le résout et le partage.
    rollupOptions: { external: [/^@tiptap\//] },
    target: 'es2020',
  },
})
