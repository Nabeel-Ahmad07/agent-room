import { build } from "esbuild";
for (const f of ["mcp", "hook"]) {
  await build({ entryPoints: [`src/${f}.js`], outfile: `dist/${f}.js`, bundle: true, platform: "node", loader: { ".png": "dataurl" },
    format: "esm", target: "node18", banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } });
}
