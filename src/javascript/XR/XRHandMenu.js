import * as THREE from 'three'

import XRConfig from './XRConfig.js'
import XRPanel, { COLORS } from './XRPanel.js'

/**
 * Wrist menu for hand tracking (Meta hand UI pattern): turn the left palm
 * toward your face and a small panel appears above it. Poke a button with
 * the right index finger, or point at it and pinch.
 *
 * On foot: Get in / Call car, turn left, turn right, Use zone, Menu
 * In car:  View, Horn, Flip car, Get out (gears: the lever on the console)
 */
export default class XRHandMenu
{
    constructor(_options)
    {
        this.app = _options.app
        this.lastPress = 0
        this.pokeInside = false
        this.key = ''

        this.panel = new XRPanel({
            renderer: this.app.renderer,
            width: 0.24,
            height: 0.16,
            pixelsPerMeter: 2600,
            draw: (_context, _panel) => this.draw(_panel)
        })
        this.panel.mesh.renderOrder = 5800
        this.panel.onClick = (_id) => this.press(_id)
        this.panel.setVisible(false)
        this.app.menu.group.add(this.panel.object)
    }

    get visible()
    {
        return this.panel.visible
    }

    /**
     * Buttons depend on the mode and the context
     */
    getButtons()
    {
        const app = this.app

        if(app.mode === 'car')
        {
            return [
                { id: 'view', label: 'View' },
                { id: 'horn', label: 'Horn' },
                { id: 'flip', label: 'Flip car' },
                { id: 'exit', label: 'Get out' }
            ]
        }

        const near = app.walker.distanceToCar() < XRConfig.carEnterDistance
        const buttons = [
            { id: 'car', label: near ? 'Get in' : 'Call car' },
            { id: 'menu', label: 'Menu' },
            { id: 'turnLeft', label: '⟲ Turn' },
            { id: 'turnRight', label: 'Turn ⟳' }
        ]

        if(app.getCurrentArea())
        {
            buttons[1] = { id: 'use', label: 'Use zone' }
        }

        return buttons
    }

    draw(_panel)
    {
        const width = _panel.canvas.width
        const height = _panel.canvas.height
        _panel.background()

        const buttons = this.getButtons()
        const gap = 22
        const buttonWidth = (width - gap * 3) / 2
        const buttonHeight = (height - gap * 3) / 2

        buttons.forEach((_button, _index) =>
        {
            const column = _index % 2
            const row = Math.floor(_index / 2)
            _panel.button(_button.id, _button.label, gap + column * (buttonWidth + gap), gap + row * (buttonHeight + gap), buttonWidth, buttonHeight, { size: 64 })
        })
    }

    press(_id)
    {
        const now = performance.now()
        if(now - this.lastPress < 450)
        {
            return
        }
        this.lastPress = now

        const app = this.app

        switch(_id)
        {
            case 'car':
                if(app.walker.distanceToCar() < XRConfig.carEnterDistance)
                {
                    app.enterCar()
                }
                else
                {
                    app.summonCar()
                }
                break

            case 'menu':
                app.menu.toggleMain()
                break

            case 'use':
                app.interactWithCurrentArea()
                break

            case 'turnLeft':
                app.turn(THREE.MathUtils.degToRad(45))
                break

            case 'turnRight':
                app.turn(- THREE.MathUtils.degToRad(45))
                break

            case 'flip':
                app.driver.flip()
                break

            case 'view':
                app.driver.cycleView()
                break

            case 'horn':
                app.world.car.honk()
                break

            case 'exit':
                app.exitCar()
                break
        }

        this.app.menu.toast(`✓ ${_id === 'turnLeft' || _id === 'turnRight' ? 'Turned' : this.getButtons().find((_button) => _button.id === _id)?.label || _id}`, 900)
    }

    update()
    {
        const hands = this.app.hands
        const left = hands.left
        const right = hands.right
        const show = left.tracked && left.palmUp && !left.grabbing

        if(!show)
        {
            if(this.panel.visible)
            {
                this.panel.setVisible(false)
            }
            this.pokeInside = false
            return
        }

        // Refresh labels when the context changes
        const key = this.getButtons().map((_button) => _button.label).join('|')
        if(key !== this.key || !this.panel.visible)
        {
            // Buttons changed under the finger (e.g. "Get in" became "Gear"):
            // the finger has to leave the panel before the next poke counts
            if(key !== this.key)
            {
                this.pokeInside = true
                this.pokeArmed = false
                this.lastPress = performance.now()
            }

            this.key = key
            this.panel.redraw()
        }
        this.panel.setVisible(true)

        // Float just above the palm, facing the eyes
        const app = this.app
        const object = this.panel.object
        const lift = 0.09 / app.scale
        object.position.copy(left.palmCenter).addScaledVector(left.palmNormal, lift)
        object.scale.setScalar(1 / app.scale)
        app.menu.faceHead(object)
        object.updateMatrixWorld(true)

        // The rig jumped (view change, teleport, getting in): finger and panel
        // can disagree for a frame, so start the poke over
        const jumped = this.lastPanelPosition && this.lastPanelPosition.distanceTo(object.position) * app.scale > 0.2
        this.lastPanelPosition = (this.lastPanelPosition || new THREE.Vector3()).copy(object.position)
        if(jumped)
        {
            this.pokeHover = false
            this.pokeArmed = false
            return
        }

        // Poke with the right index finger
        if(right.tracked)
        {
            // A poke only counts when the finger comes from the front (hovering
            // in front of the panel, then pressing in), never when the hand
            // sweeps through it sideways
            const local = this.panel.mesh.worldToLocal(right.indexTip.clone())
            const inRect = Math.abs(local.x) < this.panel.width * 0.5 && Math.abs(local.y) < this.panel.height * 0.5
            const touching = inRect && Math.abs(local.z) < 0.012
            const hovering = inRect && local.z >= 0.012 && local.z < 0.08

            // Re-armed only after pulling back clearly (or leaving the panel):
            // jitter at the surface never double-presses
            if(!inRect || local.z > 0.03)
            {
                this.pokeArmed = true
            }

            if(touching && this.pokeHover && !this.pokeInside && this.pokeArmed)
            {
                const uv = new THREE.Vector2(local.x / this.panel.width + 0.5, local.y / this.panel.height + 0.5)
                const id = this.panel.hitTest(uv)
                if(id)
                {
                    this.pokeArmed = false
                    this.press(id)
                }
            }

            this.pokeHover = hovering
            this.pokeInside = touching
        }
    }
}
