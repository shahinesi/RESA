import { copyFile, access } from 'node:fs/promises'
for (const file of ['vazirmatn/OFL.txt', 'hls.js/LICENSE']) {
  await copyFile('node_modules/'+file,'dist/'+file.replace('/','-'))
}
try {
  await access('node_modules/hls.js/NOTICE')
  await copyFile('node_modules/hls.js/NOTICE','dist/hls.js-NOTICE')
} catch (error) { if (error.code !== 'ENOENT') throw error }

// Cache only the versioned app shell. Broadcasts and channel status must stay online.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const files = ['index.html', 'manifest.webmanifest', 'mark.svg', 'icon-192.png', 'icon-512.png',
  'milad.webp', 'milad-small.webp', ...(await readdir('public/discover')).map(name=>'discover/'+name), ...(await readdir('public/stations')).map(name=>'stations/'+name),
  ...(await readdir('dist/assets')).filter(f=>!f.startsWith('hls')).map(f=>'assets/'+f)]
const hash = createHash('sha256')
const worker = await readFile('worker.js','utf8')
hash.update(worker)
for (const file of files) hash.update(await readFile('dist/'+file))
await writeFile('dist/sw.js',
  'const version="resa-shell-'+hash.digest('hex').slice(0,16)+'", files='+JSON.stringify(files.map(file=>'/'+file))+'\n'+
  worker)

