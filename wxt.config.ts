/// <reference types="node" />
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';
import { katexAssets } from './build/katex-assets';
import { lightEdition } from './build/light-edition';
import { contentMatches } from './src/site/target';

const icons = {
  16: 'icon/16.png',
  32: 'icon/32.png',
  48: 'icon/48.png',
  128: 'icon/128.png',
};

export default defineConfig({
  srcDir: 'src',
  imports: false,
  vite: ({ mode, browser }) => ({
    define: { __ASTERVEIL_PDF__: JSON.stringify(mode !== 'light') },
    plugins: [katexAssets(), ...(mode === 'light' ? [lightEdition()] : [])],
    build: {
      // NOI Linux 2.0 ships Firefox 79: keep syntax within that engine.
      ...(browser === 'firefox' ? { target: 'firefox79' as const } : {}),
      rolldownOptions: {
        output: {
          // Chromium rejects literal Unicode noncharacters (KaTeX includes U+FFFF).
          // Let the code generator escape literals without changing their values.
          minify: { codegen: { asciiOnly: true } },
        },
      },
    },
  }),
  hooks: {
    'config:resolved'(wxt) {
      const name = wxt.config.mode === 'light' ? 'Asterveil' : 'Asterveil Pro';
      const suffix = wxt.config.command === 'serve' ? '-dev' : '';
      const browserSuffix = wxt.config.browser === 'firefox' ? '-firefox' : '';
      wxt.config.outDir = resolve(wxt.config.outBaseDir, `${name}${suffix}${browserSuffix}`);
      wxt.config.zip.name = name.replaceAll(' ', '-');
      wxt.config.zip.artifactTemplate = '{{name}}-{{packageVersion}}-{{browser}}.zip';
    },
    async 'build:done'(wxt) {
      const manifest = JSON.parse(
        await readFile(resolve(wxt.config.outDir, 'manifest.json'), 'utf8'),
      );
      for (const script of manifest.content_scripts ?? []) {
        for (const file of [...(script.js ?? []), ...(script.css ?? [])]) {
          const bytes = await readFile(resolve(wxt.config.outDir, file));
          const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          for (const character of source) {
            const point = character.codePointAt(0) as number;
            if ((point >= 0xfdd0 && point <= 0xfdef) || (point & 0xffff) >= 0xfffe) {
              throw new Error(
                `Chrome cannot load ${file}: literal U+${point.toString(16).toUpperCase()}`,
              );
            }
          }
        }
      }
    },
    async 'build:publicAssets'(wxt, files) {
      const full = wxt.config.mode !== 'light';
      for (const dependency of [
        'marked',
        'dompurify',
        'katex',
        'html-to-image',
        ...(full
          ? ['pdf-lib', 'pdfjs-dist', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'tslib']
          : []),
      ]) {
        const source = resolve('node_modules', dependency);
        for (const name of await readdir(source)) {
          if (/^(license|notice|copyright)(\.|$)/i.test(name)) {
            files.push({
              absoluteSrc: resolve(source, name),
              relativeDest: `licenses/${dependency}/${name}`,
            });
          }
        }
      }
      for (const directory of full ? ['cmaps', 'standard_fonts', 'wasm', 'iccs'] : []) {
        const source = resolve('node_modules/pdfjs-dist', directory);
        for (const name of await readdir(source)) {
          files.push({
            absoluteSrc: resolve(source, name),
            relativeDest: `pdfjs/${directory}/${name}`,
          });
        }
      }
    },
  },
  manifest: ({ mode, browser }) => {
    const firefox = browser === 'firefox';
    const title = mode === 'light' ? 'Asterveil' : 'Asterveil Pro';
    const hosts = [
      '*://oj.7fa4.cn/*',
      '*://jx.7fa4.cn/*',
      '*://in.7fa4.cn/*',
      '*://10.210.57.10/*',
      '*://211.137.101.118/*',
    ];
    return {
      name: title,
      description: 'The next generation of Better Names.',
      // Firefox 79 (NOI Linux 2.0) only understands MV2 and does not know the
      // MV3-only permissions scripting / declarativeNetRequest; host patterns
      // and optional origins live in permissions / optional_permissions there.
      ...(firefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: mode === 'light' ? 'asterveil@7fa4.cn' : 'asterveil-pro@7fa4.cn',
                strict_min_version: '79.0',
                // Declare "we collect no data" for AMO's built-in data consent.
                data_collection_permissions: { required: ['none'] },
              },
            },
          }
        : { minimum_chrome_version: '120' }),
      permissions: [
        'storage',
        'activeTab',
        ...(firefox ? [] : ['scripting', 'declarativeNetRequest']),
        'alarms',
        'nativeMessaging',
        ...(mode === 'light' ? ['management' as const] : []),
        ...(firefox ? hosts : []),
      ],
      ...(mode !== 'light' && {
        web_accessible_resources: firefox
          ? ['pdfjs/*']
          : [{ resources: ['pdfjs/*'], matches: contentMatches }],
      }),
      ...(!firefox && {
        declarative_net_request: {
          rule_resources: [{ id: 'gravatar', enabled: true, path: 'gravatar-rules.json' }],
        },
      }),
      optional_permissions: firefox
        ? ['webRequest', 'http://*/*', 'https://*/*']
        : ['webRequest'],
      ...(!firefox && {
        optional_host_permissions: ['http://*/*', 'https://*/*'],
        host_permissions: hosts,
      }),
      icons,
      // WXT's popup entrypoint writes browser_action itself for MV2; setting
      // it directly keeps the title/icon instead of losing them to the popup.
      ...(firefox
        ? { browser_action: { default_title: title, default_icon: icons } }
        : { action: { default_title: title, default_icon: icons } }),
    };
  },
});
