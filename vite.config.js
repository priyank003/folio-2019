import restart from 'vite-plugin-restart'
import glsl from 'vite-plugin-glsl'
import basicSsl from '@vitejs/plugin-basic-ssl'

// `npm run dev:https` serves over HTTPS so a Quest on the same Wi-Fi can open
// the LAN URL (WebXR needs a secure context). With USB + `adb reverse`,
// plain http://localhost works too.
const https = process.env.HTTPS === '1'

// Headset testing over USB: the link drops now and then, and Vite's client
// reloads the page as soon as its live connection comes back, which ends the
// VR session. Vite 5 has no option to turn that connection off, so with
// `VR_STABLE=1 npm run dev` the client's reload-on-reconnect is patched out
// (no hot reload either: refresh by hand after an edit)
const vrStable = process.env.VR_STABLE === '1'
const noReloadOnReconnect = {
    name: 'vr-stable-no-reload-on-reconnect',
    apply: 'serve',
    transform(code, id)
    {
        if(!vrStable || !id.includes('vite/dist/client/client.mjs'))
            return

        const patched = code.replace(
            /(server connection lost[\s\S]{0,400}?)location\.reload\(\);/,
            '$1console.log(\'[vite] reconnected: not reloading (VR_STABLE)\');'
        )
        if(patched === code)
            this.warn('VR_STABLE: reload-on-reconnect not found in the Vite client')
        return patched
    }
}

export default {
    root: 'src/', // Sources files (typically where index.html is)
    publicDir: '../static/', // Path from "root" to static assets (files that are served as they are)
    server:
    {
        host: true, // Open to local network and display URL
        open: !('SANDBOX_URL' in process.env || 'CODESANDBOX_HOST' in process.env || 'NO_OPEN' in process.env), // Open if it's not a CodeSandbox
        hmr: vrStable ? false : undefined // VR_STABLE: no hot updates (see above)
    },
    build:
    {
        outDir: '../dist', // Output in the dist/ folder
        emptyOutDir: true, // Empty the folder first
        sourcemap: true // Add sourcemap
    },
    plugins:
    [
        noReloadOnReconnect,
        glsl(), // Support GLSL files
        restart({ restart: [ '../static/**', ] }), // Restart server on static file change
        ...(https ? [basicSsl()] : [])
    ],
}
