import EventEmitter from './EventEmitter.js'

export default class Time extends EventEmitter
{
    /**
     * Constructor
     * The loop is driven externally (renderer.setAnimationLoop) so the same
     * tick runs on desktop and inside a WebXR session, where window
     * requestAnimationFrame is not called.
     */
    constructor()
    {
        super()

        this.start = Date.now()
        this.current = this.start
        this.elapsed = 0
        this.delta = 16

        this.tick = this.tick.bind(this)
    }

    /**
     * Tick
     */
    tick()
    {
        const current = Date.now()

        this.delta = current - this.current
        this.elapsed = current - this.start
        this.current = current

        if(this.delta > 60)
        {
            this.delta = 60
        }

        this.trigger('tick')
    }

    /**
     * Stop
     */
    stop()
    {
        this.stopped = true
    }
}
