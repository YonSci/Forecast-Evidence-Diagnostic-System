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

// Libraries go in their own files, apart from the app's code: they change
// rarely, so they stay in the browser's cache across deploys, and a page
// without charts or maps does not download those libraries.
const lib = (names: string) => new RegExp(`node_modules[\\\\/](${names})[\\\\/]`)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), assetList()],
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
