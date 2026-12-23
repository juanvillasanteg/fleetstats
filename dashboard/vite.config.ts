import { svelte } from '@sveltejs/vite-plugin-svelte'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** For whoever opens the built file, which is not made to be read. Orca's directory looks at it too. */
const ORIGIN = '<!-- Built from dashboard/src of https://github.com/juanvillasanteg/fleetstats with "npm run build:panel". Do not edit it. -->'

/**
 * Puts the script and the styles inside index.html. Orca's desktop app would load them as files,
 * but in a browser client (`orca serve`) a panel is one document that can load nothing else.
 */
function oneFile(): Plugin {
  return {
    name: 'one-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const page = bundle['index.html']
      if (page?.type !== 'asset') return
      let html = String(page.source)
      for (const [name, file] of Object.entries(bundle)) {
        if (file === page) continue
        const tag = new RegExp(`\\s*<(?:script|link)[^>]*(?:src|href)="[^"]*${name}"[^>]*>(?:</script>)?`)
        const inside =
          file.type === 'chunk'
            ? { before: '</body>', text: `<script type="module">${file.code.replace(/<\/(?=script)/gi, '<\\/')}</script>` }
            : { before: '</head>', text: `<style>${String(file.source)}</style>` }
        html = html.replace(tag, '').replace(inside.before, () => `  ${inside.text}\n  ${inside.before}`)
        delete bundle[name]
      }
      page.source = html.replace(/^<!doctype html>\n/i, (doctype) => `${doctype}${ORIGIN}\n`)
    }
  }
}

export default defineConfig({
  root: here('.'),
  base: './',
  plugins: [svelte({ configFile: false }), oneFile()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: Number.MAX_SAFE_INTEGER, modulePreload: false, reportCompressedSize: false },
  server: { host: '127.0.0.1', port: 4196, fs: { allow: [here('..')] } }
})
