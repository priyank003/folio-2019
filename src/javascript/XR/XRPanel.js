import * as THREE from 'three'

/**
 * A flat UI panel rendered from a 2D canvas, sized in meters.
 * Text is drawn at high resolution with mipmaps + anisotropy so it stays
 * crisp at reading distance in the headset.
 *
 * Buttons are rectangles in canvas pixels; the pointer hit-tests them with
 * the intersection UV.
 */
export const COLORS = {
    background: '#2b1d16',
    backgroundAlpha: 0.88,
    text: '#fff3e6',
    muted: '#f3c9a3',
    accent: '#ff9043',
    accentText: '#2b1d16',
    button: '#4a3226',
    buttonHover: '#ff9043',
    buttonActive: '#ffd29e'
}

export const FONT = '"Comic Neue", "Comic Sans MS", sans-serif'
export const LABEL_FONT = '"Roboto Condensed", "Arial Narrow", sans-serif'

export default class XRPanel
{
    constructor(_options)
    {
        this.width = _options.width // meters
        this.height = _options.height // meters
        this.pixelsPerMeter = _options.pixelsPerMeter || 1400
        this.draw = _options.draw // (context, panel) => void
        this.renderer = _options.renderer

        this.canvas = document.createElement('canvas')
        this.canvas.width = Math.round(this.width * this.pixelsPerMeter)
        this.canvas.height = Math.round(this.height * this.pixelsPerMeter)
        this.context = this.canvas.getContext('2d')

        this.texture = new THREE.CanvasTexture(this.canvas)
        this.texture.anisotropy = this.renderer ? this.renderer.capabilities.getMaxAnisotropy() : 8
        this.texture.minFilter = THREE.LinearMipmapLinearFilter
        this.texture.magFilter = THREE.LinearFilter
        this.texture.generateMipmaps = true

        this.material = new THREE.MeshBasicMaterial({
            map: this.texture,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false
        })

        // Group in meters: the parent supplies the world scale
        this.object = new THREE.Group()
        this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(this.width, this.height), this.material)
        this.mesh.renderOrder = 5000
        this.mesh.userData.panel = this
        this.object.add(this.mesh)

        this.buttons = []
        this.hovered = null
        this.visible = true

        this.redraw()
    }

    redraw()
    {
        const context = this.context
        context.clearRect(0, 0, this.canvas.width, this.canvas.height)
        this.buttons = []
        this.draw(context, this)
        this.texture.needsUpdate = true
    }

    setVisible(_visible)
    {
        this.visible = _visible
        this.object.visible = _visible
    }

    /**
     * Drawing helpers (canvas pixels)
     */
    roundRect(_x, _y, _width, _height, _radius, _fill, _alpha = 1)
    {
        const context = this.context
        context.save()
        context.globalAlpha = _alpha
        context.fillStyle = _fill
        context.beginPath()
        context.roundRect(_x, _y, _width, _height, _radius)
        context.fill()
        context.restore()
    }

    background()
    {
        const radius = this.canvas.height * 0.08
        this.roundRect(0, 0, this.canvas.width, this.canvas.height, Math.min(radius, 60), COLORS.background, COLORS.backgroundAlpha)
    }

    text(_text, _x, _y, _size, _options = {})
    {
        const context = this.context
        context.save()
        context.font = `${_options.weight || 700} ${_size}px ${_options.font || FONT}`
        context.fillStyle = _options.color || COLORS.text
        context.textAlign = _options.align || 'left'
        context.textBaseline = _options.baseline || 'middle'
        context.fillText(_text, _x, _y, _options.maxWidth)
        context.restore()
    }

    button(_id, _label, _x, _y, _width, _height, _options = {})
    {
        const hovered = this.hovered === _id
        const active = _options.active
        const fill = hovered ? COLORS.buttonHover : (active ? COLORS.buttonActive : COLORS.button)
        const textColor = hovered || active ? COLORS.accentText : COLORS.text

        this.roundRect(_x, _y, _width, _height, _height * 0.28, fill)
        this.text(_label, _x + _width * 0.5, _y + _height * 0.53, _options.size || _height * 0.46, { align: 'center', color: textColor })

        this.buttons.push({ id: _id, x: _x, y: _y, width: _width, height: _height })
    }

    /**
     * Pointer support
     */
    hitTest(_uv)
    {
        const x = _uv.x * this.canvas.width
        const y = (1 - _uv.y) * this.canvas.height

        for(const _button of this.buttons)
        {
            if(x >= _button.x && x <= _button.x + _button.width && y >= _button.y && y <= _button.y + _button.height)
            {
                return _button.id
            }
        }

        return null
    }

    setHovered(_id)
    {
        if(_id !== this.hovered)
        {
            this.hovered = _id
            this.redraw()
            return true
        }

        return false
    }
}
