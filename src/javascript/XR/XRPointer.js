import * as THREE from 'three'

/**
 * Controller lasers.
 *
 * Point at a portfolio area (project boards, links, reset zones) or a menu
 * button and pull the trigger. Selection happens inside the WebXR "select"
 * event so opening a link counts as a user gesture.
 */
export default class XRPointer
{
    constructor(_options)
    {
        this.app = _options.app
        this.raycaster = new THREE.Raycaster()
        this.lasers = {}
        this.hover = {}
        this.areaHoverCount = new Map()

        this.setLasers()
        this.setEvents()
    }

    setLasers()
    {
        const geometry = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6, 1, true)
        geometry.translate(0, 0.5, 0)
        geometry.rotateX(- Math.PI * 0.5) // along -Z

        const cursorGeometry = new THREE.SphereGeometry(0.012, 14, 10)

        for(const _handedness of ['left', 'right'])
        {
            const material = new THREE.MeshBasicMaterial({ color: 0xfff3e6, transparent: true, opacity: 0.35, depthWrite: false })
            const line = new THREE.Mesh(geometry, material)
            line.renderOrder = 4000
            line.frustumCulled = false

            const cursorMaterial = new THREE.MeshBasicMaterial({ color: 0xff9043, depthTest: false, transparent: true })
            const cursor = new THREE.Mesh(cursorGeometry, cursorMaterial)
            cursor.renderOrder = 6000
            cursor.visible = false

            this.lasers[_handedness] = { line, cursor, material, attachedTo: null }
            this.hover[_handedness] = { type: null, target: null, button: null }
        }
    }

    setEvents()
    {
        for(let i = 0; i < 2; i++)
        {
            const ray = this.app.renderer.xr.getController(i)

            ray.addEventListener('select', (_event) =>
            {
                const handedness = _event.data && _event.data.handedness
                if(handedness)
                {
                    this.select(handedness)
                }
            })
        }
    }

    /**
     * Trigger pulled (inside the XR select event)
     */
    select(_handedness)
    {
        // Driving uses the right trigger as gas: only menus are clickable
        const hover = this.hover[_handedness]

        if(!hover || !hover.type)
        {
            return
        }

        if(hover.type === 'panel' && hover.button)
        {
            hover.target.onClick && hover.target.onClick(hover.button)
            this.app.input.hand(_handedness).pulse(0.25, 20)
        }
        else if(hover.type === 'area' && this.app.mode === 'foot')
        {
            // Hands: the left pinch aims the teleport, even over a zone
            if(_handedness === 'left' && this.app.hands.isTracked('left'))
            {
                return
            }

            hover.target.interact(false)
            this.app.input.hand(_handedness).pulse(0.35, 30)
        }
    }

    /**
     * Is this hand's laser on something clickable? (pinch = click, not grab/teleport)
     */
    isTargetingUI(_handedness, _includeAreas = true)
    {
        const hover = this.hover[_handedness]
        return !!hover && ((hover.type === 'panel' && !!hover.button) || (_includeAreas && hover.type === 'area'))
    }

    attach()
    {
        for(const _handedness in this.lasers)
        {
            const controller = this.app.controllers[_handedness]
            const laser = this.lasers[_handedness]

            if(controller && laser.attachedTo !== controller.ray)
            {
                controller.ray.add(laser.line)
                laser.attachedTo = controller.ray
            }

            if(!laser.cursor.parent)
            {
                this.app.scene.add(laser.cursor)
            }
        }
    }

    update()
    {
        this.attach()

        const app = this.app
        const menu = app.menu
        const panels = menu.getInteractivePanels()
        const panelMeshes = panels.map((_panel) => _panel.mesh)
        const onFoot = app.mode === 'foot'
        const areaMeshes = onFoot ? app.world.areas.items.filter((_area) => _area.active).map((_area) => _area.mouseMesh) : []

        for(const _handedness in this.lasers)
        {
            const laser = this.lasers[_handedness]
            const controller = app.controllers[_handedness]
            const previous = this.hover[_handedness]
            const next = { type: null, target: null, button: null }

            // In the car the hands are on the wheel: lasers only for menus
            const holding = app.grab.isHolding(_handedness)
            const enabled = !!controller && !holding && (onFoot || panelMeshes.length > 0)

            laser.line.visible = enabled
            laser.cursor.visible = false

            if(!enabled)
            {
                this.setHover(_handedness, previous, next)
                continue
            }

            const origin = new THREE.Vector3()
            const direction = new THREE.Vector3(0, 0, - 1)
            controller.ray.getWorldPosition(origin)
            direction.applyQuaternion(controller.ray.getWorldQuaternion(new THREE.Quaternion())).normalize()

            this.raycaster.set(origin, direction)
            this.raycaster.far = 40

            const intersects = this.raycaster.intersectObjects([...panelMeshes, ...areaMeshes], false)
            const hit = intersects[0]
            let length = 3 // meters

            if(hit)
            {
                length = hit.distance * app.scale

                if(hit.object.userData.panel)
                {
                    const panel = hit.object.userData.panel
                    next.type = 'panel'
                    next.target = panel
                    next.button = panel.hitTest(hit.uv)
                }
                else
                {
                    next.type = 'area'
                    next.target = app.world.areas.items.find((_area) => _area.mouseMesh === hit.object)
                }

                laser.cursor.visible = next.type === 'area' || !!next.button || next.type === 'panel'
                laser.cursor.position.copy(hit.point)
                laser.cursor.scale.setScalar(1 / app.scale)
            }

            laser.line.scale.set(1, 1, length)
            const active = next.type === 'area' || !!next.button
            laser.material.opacity = active ? 0.9 : 0.35
            laser.material.color.setHex(active ? 0xff9043 : 0xfff3e6)

            this.setHover(_handedness, previous, next)
        }
    }

    setHover(_handedness, _previous, _next)
    {
        // Panel button hover
        if(_previous.type === 'panel' && (_next.target !== _previous.target || _next.button !== _previous.button))
        {
            if(_next.target !== _previous.target)
            {
                _previous.target.setHovered(null)
            }
        }

        if(_next.type === 'panel')
        {
            _next.target.setHovered(_next.button)
        }

        // Area hover (same behavior as the mouse on the website)
        if(_previous.target !== _next.target)
        {
            if(_previous.type === 'area' && _previous.target)
            {
                this.changeAreaHover(_previous.target, - 1)
            }

            if(_next.type === 'area' && _next.target)
            {
                this.changeAreaHover(_next.target, 1)
                this.app.input.hand(_handedness).pulse(0.1, 10)
            }
        }

        this.hover[_handedness] = _next
    }

    changeAreaHover(_area, _change)
    {
        const count = (this.areaHoverCount.get(_area) || 0) + _change
        this.areaHoverCount.set(_area, Math.max(0, count))

        if(_change > 0 && count === 1)
        {
            _area.in(false)
            _area.testCar = false
        }
        else if(_change < 0 && count <= 0)
        {
            _area.out()
            _area.testCar = _area.initialTestCar
        }
    }

    reset()
    {
        for(const _handedness in this.hover)
        {
            this.setHover(_handedness, this.hover[_handedness], { type: null, target: null, button: null })
            this.lasers[_handedness].line.visible = false
            this.lasers[_handedness].cursor.visible = false
        }
    }
}
