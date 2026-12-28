import { copyFile, access } from 'node:fs/promises'
for (const file of ['vazirmatn/OFL.txt', 'hls.js/LICENSE']) {
  await copyFile('node_modules/'+file,'dist/'+file.replace('/','-'))
}
try {
  await access('node_modules/hls.js/NOTICE')
  await copyFile('node_modules/hls.js/NOTICE','dist/hls.js-NOTICE')
} catch (error) { if (error.code !== 'ENOENT') throw error }
