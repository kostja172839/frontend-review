// Trusted local HTTP factory only. Parent always passes a disposable data folder.
import { pathToFileURL } from 'node:url'
const [file, distDir, dataDir] = process.argv.slice(2)
const mod = await import(pathToFileURL(file))
const createServer = mod.createServer || mod.default?.createServer
const server = createServer({ production: true, distDir, dataDir })
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }))
process.on('disconnect', () => server.close(() => process.exit(0)))
