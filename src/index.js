import './style/main.css'
import Application from './javascript/Application.js'

const start = () =>
{
    window.application = new Application({
        $canvas: document.querySelector('.js-canvas'),
        useComposer: true
    })
}

// `?emulate`: emulated Quest 3 for desktop testing (dev only)
if(new URLSearchParams(window.location.search).has('emulate'))
{
    import('./javascript/XR/emulator.js')
        .then((_module) => _module.default())
        .catch((_error) => console.warn('[VR] Emulator failed to load', _error))
        .finally(start)
}
else
{
    start()
}
