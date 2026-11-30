import * as THREE from 'three'

import XRConfig from './XRConfig.js'
import XRPanel, { COLORS, LABEL_FONT } from './XRPanel.js'

/**
 * In-headset UI:
 * - Main panel: welcome, controls for both modes, comfort settings (B)
 * - Link confirmation before leaving VR for a project page
 * - Floating prompt over the car ("Y  Get in")
 */
export default class XRMenu
{
    constructor(_options)
    {
        this.app = _options.app
        this.renderer = this.app.renderer
        this.active = false

        this.group = new THREE.Group()
        this.group.visible = false
        this.app.scene.add(this.group)

        this.setMain()
        this.setLink()
        this.setPrompt()
        this.setToast()
    }

    setActive(_active)
    {
        this.active = _active
        this.group.visible = _active

        if(!_active)
        {
            this.main.setVisible(false)
            this.link.setVisible(false)
            this.prompt.setVisible(false)
            this.toastPanel.setVisible(false)
        }
    }

    getInteractivePanels()
    {
        const panels = [this.main, this.link]

        if(this.app.handMenu)
        {
            panels.push(this.app.handMenu.panel)
        }

        // The car prompt is a button too (handy with hand tracking)
        if(this.app.mode === 'foot')
        {
            panels.push(this.prompt)
        }

        return panels.filter((_panel) => _panel.visible)
    }

    /**
     * Place a panel in front of the head, facing it (world units)
     */
    placeInFront(_panel, _distance = 1.25, _heightOffset = - 0.12)
    {
        const app = this.app
        app.updateHeadWorld()

        const head = app.head.worldPosition
        const forward = app.head.forward
        const distance = _distance / app.scale

        _panel.object.position.set(
            head.x + forward.x * distance,
            head.y + forward.y * distance,
            head.z + _heightOffset / app.scale
        )
        _panel.object.scale.setScalar(1 / app.scale)
        this.faceHead(_panel.object)
    }

    faceHead(_object)
    {
        const head = this.app.head.worldPosition
        const normal = new THREE.Vector3(head.x - _object.position.x, head.y - _object.position.y, 0).normalize()
        const up = new THREE.Vector3(0, 0, 1)
        const right = new THREE.Vector3().crossVectors(up, normal).normalize()
        _object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal))
    }

    /**
     * Main panel
     */
    setMain()
    {
        const settings = this.app.settings

        this.main = new XRPanel({
            renderer: this.renderer,
            width: 1.15,
            height: 0.78,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.background()

                _panel.text('Welcome to the VR folio!', 70, 95, 72)
                _panel.text('Drive, hop out, grab things, and visit the projects.', 72, 165, 40, { color: COLORS.muted, weight: 400 })

                const columns = [
                    {
                        title: 'ON FOOT',
                        rows: [
                            ['L-STICK', 'Walk (click: run)'],
                            ['R-STICK ◀ ▶', 'Turn'],
                            ['R-STICK ▲', 'Teleport'],
                            ['GRIP', 'Grab & throw'],
                            ['TRIGGER', 'Point & select'],
                            ['A', 'Use the zone you stand in'],
                            ['Y', 'Get in / call the car'],
                            ['B', 'This menu']
                        ]
                    },
                    {
                        title: 'IN THE CAR',
                        rows: [
                            ['R / L TRIGGER', 'Gas / brake'],
                            ['L-STICK', 'Steer'],
                            ['R / L GRIP', 'Boost / handbrake'],
                            ['R-STICK CLICK', 'Change view (top-down!)'],
                            ['R-STICK', 'Orbit & zoom the view'],
                            ['A', 'Use the zone'],
                            ['B / X', 'Horn / recenter'],
                            ['Y', 'Get out']
                        ]
                    }
                ]

                const columnWidth = (width - 140) / 2
                columns.forEach((_column, _columnIndex) =>
                {
                    const x = 70 + _columnIndex * (columnWidth + 20)
                    _panel.text(_column.title, x, 250, 40, { color: COLORS.accent, font: LABEL_FONT })

                    _column.rows.forEach(([_key, _label], _index) =>
                    {
                        const y = 310 + _index * 54
                        _panel.text(_key, x, y, 34, { font: LABEL_FONT, color: COLORS.accent, weight: 700 })
                        _panel.text(_label, x + 230, y, 36, { maxWidth: columnWidth - 240 })
                    })
                })

                // Settings
                const settingsY = 780
                _panel.text('Comfort', 70, settingsY + 34, 36, { color: COLORS.muted })
                _panel.button('comfort-off', 'Off', 230, settingsY, 110, 66, { active: settings.comfort === 'off' })
                _panel.button('comfort-low', 'Low', 350, settingsY, 110, 66, { active: settings.comfort === 'low' })
                _panel.button('comfort-high', 'High', 470, settingsY, 110, 66, { active: settings.comfort === 'high' })

                _panel.text('Turn', 640, settingsY + 34, 36, { color: COLORS.muted })
                _panel.button('turn-snap', 'Snap', 740, settingsY, 130, 66, { active: settings.turning === 'snap' })
                _panel.button('turn-smooth', 'Smooth', 880, settingsY, 150, 66, { active: settings.turning === 'smooth' })

                _panel.text('I am', 1090, settingsY + 34, 36, { color: COLORS.muted })
                _panel.button('height-standing', 'Standing', 1180, settingsY, 170, 66, { active: settings.height === 'standing' })
                _panel.button('height-seated', 'Seated', 1360, settingsY, 150, 66, { active: settings.height === 'seated' })

                _panel.button('close', "Let's go!", width * 0.5 - 170, height - 150, 340, 96, { size: 46 })
                _panel.text('Controllers: point + trigger  ·  Hands: pinch = select, fist = grab, hold left pinch = teleport, left palm up = wrist menu, hold the wheel to drive', width * 0.5, height - 32, 27, { align: 'center', color: COLORS.muted, weight: 400, maxWidth: width - 80 })
            }
        })

        this.main.onClick = (_id) =>
        {
            const app = this.app

            if(_id === 'close')
            {
                this.main.setVisible(false)
                app.settings.seenMenu = true
            }
            else if(_id.startsWith('comfort-'))
            {
                app.settings.comfort = _id.replace('comfort-', '')
            }
            else if(_id.startsWith('turn-'))
            {
                app.settings.turning = _id.replace('turn-', '')
            }
            else if(_id.startsWith('height-'))
            {
                app.settings.height = _id.replace('height-', '')
                if(app.mode === 'foot' && app.walker.enabled)
                {
                    app.walker.applyHeight()
                }
            }

            app.saveSettings()
            this.main.redraw()
        }

        this.main.setVisible(false)
        this.group.add(this.main.object)
    }

    showMain()
    {
        this.placeInFront(this.main, 1.3, - 0.15)
        this.main.redraw()
        this.main.setVisible(true)
    }

    toggleMain()
    {
        if(this.main.visible)
        {
            this.main.setVisible(false)
            this.app.settings.seenMenu = true
            this.app.saveSettings()
        }
        else
        {
            this.showMain()
        }
    }

    /**
     * Link confirmation
     */
    setLink()
    {
        this.linkHref = null

        this.link = new XRPanel({
            renderer: this.renderer,
            width: 0.86,
            height: 0.4,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.background()

                let label = this.linkHref || ''
                try
                {
                    const url = new URL(label)
                    label = url.hostname.replace(/^www\./, '') + (url.pathname.length > 1 ? url.pathname : '')
                }
                catch(_error) {}

                _panel.text('Open this page?', 60, 85, 60)
                _panel.text(label, 60, 165, 40, { color: COLORS.accent, maxWidth: width - 120 })
                _panel.text('VR pauses and the page opens in a new tab.', 60, 230, 32, { color: COLORS.muted, weight: 400 })

                _panel.button('cancel', 'Not now', 60, height - 130, 300, 90)
                _panel.button('open', 'Open', width - 360, height - 130, 300, 90)
            }
        })

        this.link.onClick = (_id) =>
        {
            if(_id === 'open' && this.linkHref)
            {
                // Inside the XR select event: counts as a user gesture
                window.open(this.linkHref, '_blank', 'noopener')
            }

            this.link.setVisible(false)
            this.linkHref = null
        }

        this.link.setVisible(false)
        this.group.add(this.link.object)
    }

    confirmLink(_href)
    {
        this.linkHref = _href
        this.placeInFront(this.link, 1.05, - 0.1)
        this.link.redraw()
        this.link.setVisible(true)
    }

    /**
     * Floating prompt above the car
     */
    setPrompt()
    {
        this.promptText = ''
        this.promptBadge = 'Y'

        this.prompt = new XRPanel({
            renderer: this.renderer,
            width: 0.5,
            height: 0.13,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.roundRect(0, 0, width, height, height * 0.5, COLORS.background, 0.85)

                // Button badge
                const badge = height * 0.68
                _panel.roundRect(height * 0.16, (height - badge) * 0.5, badge, badge, badge * 0.5, COLORS.accent)
                _panel.text(this.promptBadge, height * 0.16 + badge * 0.5, height * 0.53, badge * (this.promptBadge === 'Y' ? 0.62 : 0.5), { align: 'center', color: COLORS.accentText, font: LABEL_FONT })
                _panel.text(this.promptText, height * 1.05, height * 0.53, height * 0.45)

                // The whole pill is one button (pinch / trigger on it)
                _panel.buttons.push({ id: 'prompt', x: 0, y: 0, width, height })
            }
        })

        this.prompt.mesh.renderOrder = 5500
        this.prompt.setVisible(false)

        // Pinch (or trigger) on the prompt does what it says
        this.prompt.onClick = () =>
        {
            const app = this.app
            if(app.mode !== 'foot')
            {
                return
            }

            if(app.walker.distanceToCar() < XRConfig.carEnterDistance)
            {
                app.enterCar()
            }
            else
            {
                app.summonCar()
            }
        }
        this.group.add(this.prompt.object)
    }

    setPromptText(_text, _badge = 'Y')
    {
        if(_text !== this.promptText || _badge !== this.promptBadge)
        {
            this.promptText = _text
            this.promptBadge = _badge
            this.prompt.redraw()
        }
    }

    /**
     * Short message floating low in front of the head (view changes...)
     */
    setToast()
    {
        this.toastText = ''
        this.toastUntil = 0

        this.toastPanel = new XRPanel({
            renderer: this.renderer,
            width: 0.78,
            height: 0.1,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.roundRect(0, 0, width, height, height * 0.5, COLORS.background, 0.88)
                _panel.text(this.toastText, width * 0.5, height * 0.53, height * 0.4, { align: 'center', maxWidth: width - height })
            }
        })

        this.toastPanel.mesh.renderOrder = 5600
        this.toastPanel.setVisible(false)
        this.group.add(this.toastPanel.object)
    }

    toast(_text, _duration = 3500)
    {
        if(_text !== this.toastText)
        {
            this.toastText = _text
            this.toastPanel.redraw()
        }

        this.toastUntil = performance.now() + _duration
        this.toastPanel.setVisible(true)
    }

    updateToast()
    {
        if(!this.toastPanel.visible)
        {
            return
        }

        if(performance.now() > this.toastUntil)
        {
            this.toastPanel.setVisible(false)
            return
        }

        // Follows the head's heading (not its pitch), just above eye level
        // so it never covers the car in the outside views
        this.placeInFront(this.toastPanel, 1.5, 0.22)
    }

    preUpdate()
    {
        // Closing a panel by walking away from it
        for(const _panel of [this.main, this.link])
        {
            if(_panel.visible)
            {
                const head = this.app.head.worldPosition
                const distance = head.distanceTo(_panel.object.position) * this.app.scale
                if(distance > 4)
                {
                    _panel.setVisible(false)
                }
            }
        }
    }

    postUpdate()
    {
        if(!this.active)
        {
            return
        }

        this.updateToast()

        const app = this.app
        const car = app.world.car

        // "Y Get in" over the car when close enough, on foot
        if(car && app.mode === 'foot' && app.walker.enabled)
        {
            const distance = app.walker.distanceToCar()
            const near = distance < XRConfig.carEnterDistance

            // Far reminder: shown for a few seconds each time the car ends up
            // far away, so it never sits in front of the content
            const now = performance.now()
            if(distance > 25 && this.farReminderArmed !== false)
            {
                this.farReminderArmed = false
                this.farReminderUntil = now + 6000
            }
            else if(distance < 12)
            {
                this.farReminderArmed = true
            }
            const far = distance > 25 && now < (this.farReminderUntil || 0)

            this.setPromptText(near ? 'Get in' : 'Call the car', app.hands.anyTracked ? '✋' : 'Y')
            this.prompt.setVisible(near || far)

            if(near)
            {
                this.prompt.object.position.set(car.position.x, car.position.y, car.position.z + 1.55)
            }
            else
            {
                // Far away: a small reminder low in front of the player
                const head = app.head.worldPosition
                const forward = app.head.forward
                this.prompt.object.position.set(head.x + forward.x * 1.6 / app.scale, head.y + forward.y * 1.6 / app.scale, head.z - 0.75 / app.scale)
            }

            this.prompt.object.scale.setScalar(1 / app.scale * (near ? 1.4 : 0.8))
            this.faceHead(this.prompt.object)
        }
        else
        {
            this.prompt.setVisible(false)
        }
    }
}
