import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

const vendor = new URL("../vendor/", import.meta.url);
const fonts = new URL("../vendor/fonts/", import.meta.url);
await mkdir(vendor, { recursive: true });
await mkdir(fonts, { recursive: true });

await Promise.all([
  copyFile(
    new URL("../node_modules/p5/lib/p5.min.js", import.meta.url),
    new URL("p5.min.js", vendor),
  ),
  copyFile(
    new URL("../node_modules/gifenc/dist/gifenc.esm.js", import.meta.url),
    new URL("gifenc.esm.js", vendor),
  ),
  copyFile(
    new URL("../node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2", import.meta.url),
    new URL("archivo-400.woff2", fonts),
  ),
  copyFile(
    new URL("../node_modules/@fontsource/archivo/files/archivo-latin-600-normal.woff2", import.meta.url),
    new URL("archivo-600.woff2", fonts),
  ),
  copyFile(
    new URL("../node_modules/@fontsource/archivo/files/archivo-latin-700-normal.woff2", import.meta.url),
    new URL("archivo-700.woff2", fonts),
  ),
  copyFile(
    new URL("../node_modules/@fontsource/archivo/files/archivo-latin-800-normal.woff2", import.meta.url),
    new URL("archivo-800.woff2", fonts),
  ),
  copyFile(
    new URL("../node_modules/@fontsource/space-mono/files/space-mono-latin-400-normal.woff2", import.meta.url),
    new URL("space-mono-400.woff2", fonts),
  ),
]);

await build({
  entryPoints: [new URL("../node_modules/gifuct-js/src/index.js", import.meta.url).pathname],
  outfile: new URL("gifuct-js.js", vendor).pathname,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2020"],
});
