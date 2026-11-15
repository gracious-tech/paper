
import type {IncomingMessage, ServerResponse} from 'node:http'

import plugin_vue from '@vitejs/plugin-vue'
import {defineConfig, type Plugin} from 'vite'

import {get_snapshot} from './backend/snapshot.ts'


// The stats dashboard is only ever a dev server: the page plus one middleware route that hands
// it the (cached or refreshed) snapshot. Nothing is built or deployed


async function handle_snapshot(req:IncomingMessage, res:ServerResponse):Promise<void>{
    // GET returns the cached snapshot (fetching one if there's none); POST refetches. A refresh
    // must carry a custom header, which another site's page can't send without a CORS
    // preflight Vite won't grant, so no website can make this tool hit Firestore
    const refresh = req.method === 'POST'
    res.setHeader('Content-Type', 'application/json')
    if (refresh && req.headers['x-stats-refresh'] !== '1'){
        res.statusCode = 403
        res.end(JSON.stringify({error: 'Missing x-stats-refresh header'}))
        return
    }
    try {
        res.end(JSON.stringify(await get_snapshot(refresh)))
    } catch (error){
        console.error(error)
        res.statusCode = 500
        res.end(JSON.stringify({error: error instanceof Error ? error.message : String(error)}))
    }
}


function plugin_api():Plugin{
    // Mount the snapshot route on the dev server
    return {
        name: 'stats-api',
        configureServer(server){
            server.middlewares.use('/api/snapshot', (req, res) => {
                void handle_snapshot(req, res)
            })
        },
    }
}


export default defineConfig({
    clearScreen: false,
    plugins: [plugin_vue(), plugin_api()],
    server: {
        host: 'localhost',  // The snapshot holds user ids, so never listen beyond this machine
        port: 5310,
        strictPort: true,
    },
})
