import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const ZONES = [
  'wall',
  'reception',
  'sofa-area',
  'cabins',
  'strength',
  'dumbbells',
  'hyrox',
  'pilates',
  'zumba',
  'wellness',
  'mens-locker',
  'wellness-2',
  'womens-locker',
  'ladies-dressing',
];

const SUPPORTED_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

function resolvePanoramaAssets(publicDir) {
  const panoDir = path.join(publicDir, 'assets', 'panoramas');
  const resolved = {};

  for (const zone of ZONES) {
    let foundFile = `${zone}.png`;
    for (const ext of SUPPORTED_EXTS) {
      const candidate = path.join(panoDir, `${zone}${ext}`);
      if (fs.existsSync(candidate)) {
        foundFile = `${zone}${ext}`;
        break;
      }
    }
    resolved[zone] = `/assets/panoramas/${foundFile}`;
  }

  return resolved;
}

function vyomiPanoramasPlugin() {
  let publicDir = path.resolve('public');

  return {
    name: 'vyomi-panoramas-auto-detect',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    resolveId(id) {
      if (id === 'virtual:panoramas') {
        return '\0virtual:panoramas';
      }
    },
    load(id) {
      if (id === '\0virtual:panoramas') {
        const assets = resolvePanoramaAssets(publicDir);
        return `export const PANORAMA_ASSETS = ${JSON.stringify(assets)};`;
      }
    },
    transformIndexHtml(html) {
      const assets = resolvePanoramaAssets(publicDir);
      const assetTags = Object.entries(assets)
        .map(
          ([zone, src]) =>
            `      <img id="tex-${zone}" src="${src}" crossorigin="anonymous" decoding="async" />`
        )
        .join('\n');

      return html
        .replace('<!-- VYOMI_PANORAMA_ASSETS -->', assetTags)
        .replaceAll('__VYOMI_PANORAMA_COUNT__', String(Object.keys(assets).length));
    },
  };
}

// `npm run dev:phone` serves over HTTPS on the local network: phones only allow the
// motion sensors (head tracking + footstep detection) and WebXR on secure pages.
export default defineConfig(({ mode }) => ({
  plugins: [vyomiPanoramasPlugin(), ...(mode === 'phone' ? [basicSsl()] : [])],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: {
      // Two pages: the tour, and the guide's phone remote
      input: {
        main: path.resolve('index.html'),
        remote: path.resolve('remote.html'),
      },
    },
  },
}));
