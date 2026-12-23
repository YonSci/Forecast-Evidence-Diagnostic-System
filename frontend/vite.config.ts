import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Writes /asset-list.json: every file of the build under /assets/. The
 * service worker reads it to save the whole app for offline use (each page
 * is its own file, so index.html no longer names them all) and to know which
 * saved files an older build left behind.
 */
function assetList(): Plugin {
  return {
    name: 'asset-list',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `/${f}`).sort()
      this.emitFile({ type: 'asset', fileName: 'asset-list.json', source: JSON.stringify({ files }) })
    },
  }
}

/**
 * Starts the opened page's own files downloading at once, alongside React,
 * instead of after the app has started and asked for them: a small script
 * at the top of index.html maps each address to its files (the page and the
 * libraries it imports) and adds a modulepreload link for each.
 *
 * The pages come from src/pages/load.ts: the dashboard tabs' `path: () =>
 * import("./dashboard/File")` lines and the `export const Name = page(() =>
 * import("./Name")` lines (address /kebab-name). The build fails if a page
 * is found there but not in the bundle.
 */
function pageFiles(): Plugin {
  const src = readFileSync(new URL('./src/pages/load.ts', import.meta.url), 'utf8')
  const routes: [string, string][] = []
  for (const m of src.matchAll(/^\s+"?([a-z-]+)"?: \(\) => import\("\.\/dashboard\/(\w+)"\)/gm)) routes.push([`/dashboard/${m[1]}`, `src/pages/dashboard/${m[2]}.tsx`])
  for (const m of src.matchAll(/^export const (\w+) = page\(\(\) => import\("\.\/(\w+)"\)/gm)) {
    routes.push([`/${m[1].replace(/(?<=[a-z])(?=[A-Z])/g, '-').toLowerCase()}`, `src/pages/${m[2]}.tsx`])
  }
  return {
    name: 'page-files',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle
        if (!bundle) return html
        const chunks = Object.values(bundle).filter((c) => c.type === 'chunk')
        const entry = chunks.find((c) => c.isEntry)!
        const early = new Set([entry.fileName, ...entry.imports])
        const byFile = new Map(chunks.map((c) => [c.fileName, c]))
        const files: string[] = []
        const map: Record<string, number[]> = {}
        for (const [route, mod] of routes) {
          const chunk = chunks.find((c) => c.facadeModuleId?.replace(/\\/g, '/').endsWith(mod))
          if (!chunk) throw new Error(`page-files: no file for ${route} (${mod})`)
          const need = new Set<string>()
          const walk = (f: string) => {
            if (need.has(f) || early.has(f)) return
            need.add(f)
            byFile.get(f)?.imports.forEach(walk)
          }
          walk(chunk.fileName)
          map[route] = [...need].map((f) => {
            const i = files.indexOf(`/${f}`)
            return i >= 0 ? i : files.push(`/${f}`) - 1
          })
        }
        if (!routes.some(([r]) => r.startsWith('/dashboard/'))) throw new Error('page-files: no dashboard tabs found in load.ts')
        map['/dashboard'] = map['/dashboard/drivers'] // the dashboard opens on Oceanic drivers
        const script =
          `(function(){var f=${JSON.stringify(files)},m=${JSON.stringify(map)},p=location.pathname.replace(/\\/+$/,"")||"/",n=m[p];` +
          `if(n)n.forEach(function(i){var l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=f[i];document.head.appendChild(l)})})()`
        return { html, tags: [{ tag: 'script', children: script, injectTo: 'head-prepend' }] }
      },
    },
  }
}

// Libraries go in their own files, apart from the app's code: they change
// rarely, so they stay in the browser's cache across deploys, and a page
// without charts or maps does not download those libraries.
const lib = (names: string) => new RegExp(`node_modules[\\\\/](${names})[\\\\/]`)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), assetList(), pageFiles()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: lib('react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser'), priority: 3 },
            { name: 'maps', test: lib('leaflet|react-leaflet|@react-leaflet'), priority: 2 },
            { name: 'charts', test: /node_modules[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
})
