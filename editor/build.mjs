import { build } from 'esbuild'
import { cp, rm, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
await rm('dist', { recursive: true, force: true }); await mkdir('dist/katex/fonts', { recursive: true })
const { metafile } = await build({ metafile: true, entryPoints: ['src/main.js'], outdir: 'dist', bundle: true, format: 'esm', splitting: true, minify: true, target: 'safari18', chunkNames: 'chunks/[hash]', legalComments: 'none', logLevel: 'info', logLimit: 5 })
await build({ entryPoints: ['src/style.css'], outdir: 'dist', minify: true, target: 'safari18' })
// 核心模块全部预加载，避免逐层发现依赖造成的瀑布
const seen = new Set(), walk = f => { for (const i of metafile.outputs[f].imports) if (i.kind === 'import-statement' && !seen.has(i.path)) { seen.add(i.path); walk(i.path) } }
walk('dist/main.js')
const links = [...seen].map(f => `<link rel="modulepreload" href="${f.replace('dist/', '')}">`).join('\n')
await writeFile('dist/index.html', (await readFile('src/index.html', 'utf8')).replace('</head>', links + '\n</head>'))
console.log('core chunks', seen.size, [...seen, 'dist/main.js'].reduce((n, f) => n + metafile.outputs[f].bytes, 0))
await cp('node_modules/katex/dist/katex.min.css', 'dist/katex/katex.min.css')
for (const f of await readdir('node_modules/katex/dist/fonts')) if (f.endsWith('.woff2')) await cp('node_modules/katex/dist/fonts/' + f, 'dist/katex/fonts/' + f)

// 随应用分发的第三方代码，附上各自的许可证
const pkgs = new Set(['katex'])
for (const f of Object.keys(metafile.inputs)) { const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f); if (m) pkgs.add(m[0].replace(/^.*?node_modules\//, '')) }
let text = '素笺包含以下开源软件，版权归各自作者所有。\n'
for (const name of [...pkgs].sort()) {
  const dir = 'node_modules/' + name, meta = JSON.parse(await readFile(dir + '/package.json', 'utf8'))
  const files = (await readdir(dir)).filter(f => /^(licen[sc]e|copying|notice)/i.test(f))
  text += `\n${'='.repeat(72)}\n${meta.name} ${meta.version}（${meta.license ?? '见下文'}）\n${typeof meta.repository === 'string' ? meta.repository : meta.repository?.url ?? ''}\n\n`
  for (const f of files) text += await readFile(`${dir}/${f}`, 'utf8') + '\n'
  if (!files.length) console.log('无许可证文件', meta.name, meta.license)
}
await writeFile('dist/THIRD-PARTY-LICENSES.txt', text)
console.log('licenses', pkgs.size)
