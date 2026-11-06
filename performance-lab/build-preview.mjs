import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [output] = process.argv.slice(2);
if (!output) throw new Error('Pass the output path for the standalone HTML preview.');

const root = dirname(fileURLToPath(import.meta.url));
const result = await build({ root, configFile: false, base: './',
  build: { write: false, assetsInlineLimit: 3_000_000, chunkSizeWarningLimit: 3000 } });
const files = new Map(result.output.map(item => [item.fileName, item.type === 'chunk' ? item.code : String(item.source)]));
const page = files.get('index.html');
if (!page) throw new Error('Preview index.html was not built.');

const scriptTag = /<script type="module"[^>]*src="([^"]+)"><\/script>/;
const styleTag = /<link rel="stylesheet"[^>]*href="([^"]+)">/;
const asset = pattern => files.get(page.match(pattern)?.[1]?.replace(/^\.\//, ''));
const script = asset(scriptTag), css = asset(styleTag);
if (!script?.includes('data:image/png;base64,') || /<\/script/i.test(script) || !css) {
  throw new Error('The standalone preview must embed its script, style and original image.');
}

const html = page.replace(scriptTag, () => `<script type="module">\n${script}\n</script>`)
  .replace(styleTag, () => `<style>\n${css}\n</style>`);
const destination = resolve(output);
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, html);
console.log(destination);
