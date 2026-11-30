import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import XRPanel, { COLORS, LABEL_FONT } from './XRPanel.js'
import { matcapSharedUniforms } from '../Materials/Matcap.js'

/**
 * Car interior for first-person driving.
 *
 * The website's car is an open jeep modelled to be seen from outside: from
 * the driver's seat its shell is see-through. In VR the driver sits in a
 * real cabin instead: dashboard with a live speedometer, tinted windshield
 * with A-pillars, doors with sills and side windows, roof and headliner,
 * mirrors, seats and a console. The original body is trimmed behind the
 * windshield (clipping plane) so only the hood, headlights and antenna stay
 * visible through the glass. The cabin also helps comfort: it frames the
 * view and blocks peripheral optic flow (Meta locomotion guidance).
 *
 * Units: chassis local world units (x forward, y left, z up).
 */
const INNER = 0.385 // inner face of the doors
const SILL = 0.925
const ROOF = 1.37
const COWL = new THREE.Vector2(0.5, 0.845) // windshield base (x, z), just above the hood (z 0.80)
const HEADER = new THREE.Vector2(0.2, 1.36) // windshield top (x, z)
const CUT_X = 0.4 // original body is hidden behind this plane while driving
export const GEAR_TILT = 0.3 // gear lever rest angle in D (forward) / R (back), radians
export const GEAR_TILT_MAX = 0.42

export default class XRCockpit
{
    constructor(_options)
    {
        this.app = _options.app
        this.seat = _options.seat
        this.world = this.app.world
        this.chassis = this.world.car.chassis.object
        this.materials = this.world.materials.shades.items

        this.handWheelAngle = null
        this.handsMode = false

        this.group = new THREE.Group()
        this.group.name = 'xrCockpit'
        this.group.visible = false
        this.chassis.add(this.group)

        this.parts = new Map() // material -> geometries

        this.buildDashboard()
        this.buildFrame()
        this.buildDoors()
        this.buildSeats()
        this.buildMirrors()
        this.mergeParts()

        this.buildGlass()
        this.buildSteeringWheel()
        this.buildSpeedometer()
        this.buildScreen()
        this.buildGearLever()
        this.setExteriorClipping()
    }

    /**
     * Geometry helpers
     */
    add(_material, _geometry, _matrix)
    {
        _geometry.applyMatrix4(_matrix)

        for(const _name of Object.keys(_geometry.attributes))
        {
            if(_name !== 'position' && _name !== 'normal')
            {
                _geometry.deleteAttribute(_name)
            }
        }

        const geometry = _geometry.index ? _geometry.toNonIndexed() : _geometry

        if(!this.parts.has(_material))
        {
            this.parts.set(_material, [])
        }
        this.parts.get(_material).push(geometry)
    }

    box(_material, _size, _position, _rotation = null)
    {
        const matrix = new THREE.Matrix4()
        const quaternion = _rotation ? new THREE.Quaternion().setFromEuler(_rotation) : new THREE.Quaternion()
        matrix.compose(new THREE.Vector3(..._position), quaternion, new THREE.Vector3(1, 1, 1))
        this.add(_material, new THREE.BoxGeometry(..._size), matrix)
    }

    /**
     * Box laid along the windshield slope (A-pillars)
     */
    slopedBox(_material, _width, _thickness, _y, _extend = 0.03)
    {
        const slope = new THREE.Vector3(HEADER.x - COWL.x, 0, HEADER.y - COWL.y)
        const length = slope.length() + _extend
        slope.normalize()

        const xAxis = new THREE.Vector3(0, 1, 0)
        const zAxis = new THREE.Vector3().crossVectors(xAxis, slope)
        const matrix = new THREE.Matrix4().makeBasis(xAxis, slope, zAxis)
        matrix.setPosition((COWL.x + HEADER.x) * 0.5, _y, (COWL.y + HEADER.y) * 0.5)

        this.add(_material, new THREE.BoxGeometry(_width, length, _thickness), matrix)
    }

    /**
     * Matrix for a flat panel facing the driver's eye (+Z toward the eye)
     */
    facingEye(_position, _extraTilt = 0)
    {
        const position = new THREE.Vector3(..._position)
        const toEye = this.seat.clone().sub(position)
        toEye.y = 0
        toEye.z += _extraTilt
        toEye.normalize()

        const xAxis = new THREE.Vector3(0, - 1, 0) // driver's right
        const yAxis = new THREE.Vector3().crossVectors(toEye, xAxis).normalize()
        return new THREE.Matrix4().makeBasis(xAxis, yAxis, toEye).setPosition(position)
    }

    /**
     * Parts
     */
    buildDashboard()
    {
        const { black, beige, gray, metal } = this.materials
        const y = this.seat.y

        // Body, padded top with an overhang, accent strip
        // Top at z 0.84 so the hood (z 0.80) shows over it
        this.box(black, [0.16, 0.82, 0.27], [0.44, 0, 0.68])
        this.box(black, [0.22, 0.84, 0.045], [0.41, 0, 0.8175])
        this.box(beige, [0.012, 0.8, 0.024], [0.356, 0, 0.62])

        // Vents
        for(const _y of [0.33, - 0.06, - 0.33])
        {
            this.box(gray, [0.012, 0.08, 0.026], [0.355, _y, 0.775])
        }

        // Instrument visor over the speedometer
        // (a short lip ahead of the gauge so it never hides it)
        this.box(black, [0.08, 0.25, 0.012], [0.368, y, 0.93], new THREE.Euler(0, - 0.2, 0))
        this.box(black, [0.075, 0.012, 0.085], [0.36, y + 0.125, 0.88])
        this.box(black, [0.075, 0.012, 0.085], [0.36, y - 0.125, 0.88])

        // Steering column shroud
        this.box(black, [0.12, 0.07, 0.07], [0.33, y, 0.77], new THREE.Euler(0, - 0.45, 0))

        // Center console (the gear lever is its own part, see buildGearLever)
        this.box(black, [0.5, 0.12, 0.16], [0.1, - 0.025, 0.6])

        // Floor
        this.box(black, [1.04, 0.86, 0.03], [0, 0, 0.515])
    }

    buildFrame()
    {
        const { red, beige, black } = this.materials

        // A-pillars along the windshield edges
        this.slopedBox(red, 0.05, 0.065, INNER + 0.02)
        this.slopedBox(red, 0.05, 0.065, - INNER - 0.02)

        // Header above the windshield, roof, headliner
        this.box(red, [0.1, 0.86, 0.06], [0.19, 0, ROOF])
        this.box(red, [0.74, 0.86, 0.04], [- 0.16, 0, ROOF + 0.02])
        this.box(beige, [0.72, 0.8, 0.012], [- 0.16, 0, ROOF - 0.006])

        // B and C pillars, rear header, lower rear wall
        for(const _side of [1, - 1])
        {
            this.box(red, [0.09, 0.05, ROOF - SILL], [- 0.425, _side * (INNER + 0.02), (ROOF + SILL) * 0.5])
            this.box(red, [0.05, 0.05, ROOF - SILL], [- 0.505, _side * (INNER + 0.02), (ROOF + SILL) * 0.5])
        }
        this.box(red, [0.05, 0.86, 0.05], [- 0.51, 0, ROOF - 0.01])
        this.box(black, [0.04, 0.82, SILL - 0.52], [- 0.51, 0, (SILL + 0.52) * 0.5])
    }

    buildDoors()
    {
        const { red, black, brown, metal } = this.materials

        for(const _side of [1, - 1])
        {
            const y = _side * (INNER + 0.02)

            // Inner panel, window sill cap, armrest
            this.box(black, [0.98, 0.04, SILL - 0.52], [- 0.01, y, (SILL + 0.52) * 0.5])
            this.box(red, [0.96, 0.075, 0.035], [- 0.02, _side * (INNER + 0.01), SILL])
            this.box(brown, [0.3, 0.05, 0.03], [- 0.1, _side * (INNER - 0.015), 0.8])

            // Handle: the passenger one is trim, the driver's one opens the
            // door (grab it to get out, see XRDoors)
            if(_side === - 1)
            {
                this.box(metal, [0.06, 0.012, 0.02], [0.12, _side * (INNER - 0.003), 0.865])
            }
            else
            {
                this.box(black, [0.1, 0.006, 0.045], [0.12, INNER - 0.001, 0.865]) // recess
            }
        }

        // Driver's door handle, its own mesh so it can light up when a hand is near
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.018, 0.022), metal)
        handle.position.set(0.12, INNER - 0.014, 0.865)
        handle.frustumCulled = false
        this.group.add(handle)
        this.doorHandle = handle
    }

    buildSeats()
    {
        const { brown } = this.materials

        for(const _y of [this.seat.y, - 0.2])
        {
            this.box(brown, [0.34, 0.3, 0.1], [- 0.1, _y, 0.61])
            this.box(brown, [0.1, 0.3, 0.48], [- 0.31, _y, 0.89], new THREE.Euler(0, - 0.12, 0))
            this.box(brown, [0.06, 0.14, 0.095], [- 0.335, _y, 1.205])
        }
    }

    buildMirrors()
    {
        const { red, black, metal } = this.materials

        // Side mirrors, outside the doors, visible through the side windows
        for(const _side of [1, - 1])
        {
            this.box(black, [0.04, 0.06, 0.02], [0.47, _side * 0.445, 0.95])
            this.box(red, [0.07, 0.11, 0.075], [0.47, _side * 0.5, 0.975])
            this.box(metal, [0.006, 0.095, 0.06], [0.433, _side * 0.5, 0.975])
        }

        // Rear-view mirror hanging from the header
        this.box(black, [0.02, 0.02, 0.05], [0.18, 0.02, 1.335])
        this.box(black, [0.03, 0.17, 0.055], [0.17, 0.02, 1.29])
        this.box(metal, [0.005, 0.15, 0.042], [0.153, 0.02, 1.29])
    }

    mergeParts()
    {
        for(const [_material, _geometries] of this.parts)
        {
            const geometry = mergeGeometries(_geometries, false)
            const mesh = new THREE.Mesh(geometry, _material)
            mesh.frustumCulled = false
            this.group.add(mesh)
        }

        this.parts.clear()
    }

    /**
     * Glass: faint tint, dark ceramic border, a soft sheen and (windshield)
     * a tinted sun strip. Reads clearly as glass without hiding the road.
     */
    buildGlass()
    {
        const makeMaterial = (_band) => new THREE.ShaderMaterial({
            uniforms: {
                uBand: { value: _band }
            },
            vertexShader: /* glsl */`
                varying vec2 vUv;

                void main()
                {
                    vUv = uv;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                uniform float uBand;
                varying vec2 vUv;

                void main()
                {
                    float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
                    float frame = 1.0 - smoothstep(0.012, 0.03, edge);
                    float dots = (1.0 - smoothstep(0.03, 0.06, edge)) * 0.35;
                    float band = smoothstep(1.0 - uBand, 1.0, vUv.y) * step(0.001, uBand);
                    float sheen = smoothstep(0.08, 0.0, abs(fract(vUv.x * 0.9 + vUv.y * 0.55) - 0.5) - 0.32) * 0.07;

                    float alpha = 0.09 + sheen + band * 0.45 + max(frame * 0.92, dots);
                    vec3 color = mix(vec3(0.93, 0.97, 1.0), vec3(0.06, 0.05, 0.05), clamp(max(frame, band) + dots, 0.0, 1.0));
                    gl_FragColor = vec4(color, alpha);
                }
            `,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide
        })

        // Windshield
        const slope = new THREE.Vector3(HEADER.x - COWL.x, 0, HEADER.y - COWL.y)
        const length = slope.length()
        slope.normalize()
        const xAxis = new THREE.Vector3(0, - 1, 0)
        const zAxis = new THREE.Vector3().crossVectors(xAxis, slope)
        const windshield = new THREE.Mesh(new THREE.PlaneGeometry(INNER * 2 + 0.02, length), makeMaterial(0.13))
        windshield.matrixAutoUpdate = false
        windshield.matrix.makeBasis(xAxis, slope, zAxis).setPosition((COWL.x + HEADER.x) * 0.5, 0, (COWL.y + HEADER.y) * 0.5)
        windshield.renderOrder = 4500
        windshield.frustumCulled = false
        this.group.add(windshield)

        // Side and rear windows (UVs normalized to their bounds)
        const geometries = []
        for(const _side of [1, - 1])
        {
            const shape = new THREE.Shape()
            shape.moveTo(- 0.405, SILL + 0.012)
            shape.lineTo(COWL.x - 0.01, SILL + 0.012)
            shape.lineTo(HEADER.x + 0.015, ROOF - 0.02)
            shape.lineTo(- 0.405, ROOF - 0.02)
            shape.closePath()

            const geometry = new THREE.ShapeGeometry(shape)
            this.normalizeUvs(geometry)
            geometry.rotateX(Math.PI * 0.5) // shape XY -> chassis XZ
            geometry.translate(0, _side * (INNER + 0.025), 0)
            geometries.push(geometry)
        }

        const rear = new THREE.PlaneGeometry(INNER * 2 - 0.02, ROOF - SILL - 0.04)
        rear.rotateX(Math.PI * 0.5) // XY -> XZ
        rear.rotateZ(Math.PI * 0.5) // width along y, facing forward
        rear.translate(- 0.508, 0, (ROOF + SILL) * 0.5)
        geometries.push(rear)

        const windows = new THREE.Mesh(mergeGeometries(geometries, false), makeMaterial(0))
        windows.renderOrder = 4500
        windows.frustumCulled = false
        this.group.add(windows)
    }

    normalizeUvs(_geometry)
    {
        _geometry.computeBoundingBox()
        const { min, max } = _geometry.boundingBox
        const position = _geometry.attributes.position
        const uv = _geometry.attributes.uv

        for(let i = 0; i < position.count; i++)
        {
            uv.setXY(i, (position.getX(i) - min.x) / (max.x - min.x), (position.getY(i) - min.y) / (max.y - min.y))
        }
        uv.needsUpdate = true
    }

    buildSteeringWheel()
    {
        const material = this.materials.black
        const scale = 1 / this.app.scale

        this.wheel = new THREE.Group()
        this.wheel.position.set(this.seat.x + 0.28, this.seat.y, this.seat.z - 0.32)
        this.wheel.rotation.y = 0.45 // face tilted up toward the driver
        this.wheel.scale.setScalar(scale)
        this.group.add(this.wheel)

        // Rim, hub and spokes in meters, merged into one draw
        const geometries = []
        const rim = new THREE.TorusGeometry(0.18, 0.022, 14, 48)
        rim.rotateY(Math.PI * 0.5)
        geometries.push(rim)

        const hub = new THREE.CylinderGeometry(0.05, 0.05, 0.045, 20)
        hub.rotateZ(Math.PI * 0.5)
        geometries.push(hub)

        for(let i = 0; i < 3; i++)
        {
            const angle = i * Math.PI * 2 / 3 + Math.PI
            const spoke = new THREE.BoxGeometry(0.02, 0.18, 0.026)
            spoke.rotateX(Math.PI * 0.5 - angle)
            spoke.translate(0, Math.sin(angle) * 0.09, Math.cos(angle) * 0.09)
            geometries.push(spoke)
        }

        const clean = geometries.map((_geometry) =>
        {
            _geometry.deleteAttribute('uv')
            return _geometry.index ? _geometry.toNonIndexed() : _geometry
        })

        this.wheelSpin = new THREE.Mesh(mergeGeometries(clean, false), material)
        this.wheelSpin.frustumCulled = false
        this.wheel.add(this.wheelSpin)

        const column = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.22, 12), material)
        column.rotation.z = Math.PI * 0.5
        column.position.x = 0.12
        this.wheel.add(column)
    }

    /**
     * Live speedometer in the binnacle
     */
    buildSpeedometer()
    {
        this.speed = { value: 0, gear: 'N', boost: false, lastDraw: 0, key: '' }

        this.speedometer = new XRPanel({
            renderer: this.app.renderer,
            width: 0.24,
            height: 0.085,
            pixelsPerMeter: 2600,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.roundRect(0, 0, width, height, 40, '#121010', 1)

                // Speed bar
                const fraction = Math.min(this.speed.value / 120, 1)
                _panel.roundRect(36, height - 44, width - 72, 14, 7, '#3a2a22', 1)
                _panel.roundRect(36, height - 44, Math.max(14, (width - 72) * fraction), 14, 7, COLORS.accent, 1)

                _panel.text(String(Math.round(this.speed.value)), width * 0.36, height * 0.4, 120, { align: 'right', font: LABEL_FONT })
                _panel.text('km/h', width * 0.38, height * 0.5, 44, { color: COLORS.muted, font: LABEL_FONT })

                const gearColor = this.speed.gear === 'R' ? '#ff5a3c' : COLORS.accent
                _panel.text(this.speed.gear, width * 0.78, height * 0.4, 110, { align: 'center', color: gearColor, font: LABEL_FONT })

                if(this.speed.boost)
                {
                    _panel.text('BOOST', width * 0.93, height * 0.42, 40, { align: 'center', color: '#ffd29e', font: LABEL_FONT })
                }
            }
        })

        const object = this.speedometer.object
        object.matrixAutoUpdate = false
        const matrix = this.facingEye([0.318, this.seat.y, 0.889], 0.05)
        matrix.scale(new THREE.Vector3(1 / this.app.scale, 1 / this.app.scale, 1 / this.app.scale))
        object.matrix.copy(matrix)
        this.speedometer.mesh.renderOrder = 4600
        this.group.add(object)
    }

    /**
     * Center screen with the driving controls (hides once learnt)
     */
    buildScreen()
    {
        this.screen = new XRPanel({
            renderer: this.app.renderer,
            width: 0.46,
            height: 0.12,
            pixelsPerMeter: 1800,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                _panel.roundRect(0, 0, width, height, 30, '#121010', 1)

                const items = this.handsMode
                    ? [['Hold wheel', 'gas · steer'], ['Let go', 'brake'], ['Gear lever', 'fwd D · back R'], ['Palm up', 'view · exit']]
                    : [['RT', 'gas'], ['LT', 'brake'], ['L-stick', 'steer'], ['grip', 'boost'], ['R-click', 'view'], ['B', 'horn'], ['Y', 'get out']]
                const step = width / items.length
                items.forEach(([_key, _label], _index) =>
                {
                    const x = step * (_index + 0.5)
                    _panel.text(_key, x, height * 0.36, 50, { align: 'center', color: COLORS.accent, font: LABEL_FONT, maxWidth: step * 0.92 })
                    _panel.text(_label, x, height * 0.7, 44, { align: 'center', maxWidth: step * 0.92 })
                })
            }
        })

        const object = this.screen.object
        object.matrixAutoUpdate = false
        const matrix = this.facingEye([0.345, - 0.17, 0.725], 0.12)
        matrix.scale(new THREE.Vector3(1 / this.app.scale, 1 / this.app.scale, 1 / this.app.scale))
        object.matrix.copy(matrix)
        this.screen.mesh.renderOrder = 4600
        this.group.add(object)
    }

    /**
     * Gear lever on the console, at the driver's right hand: grab the knob
     * (fist or pinch), push it forward for D, pull it back for R. It tilts
     * around the car's lateral axis from a pivot on the console top, and a
     * plate around its base lights the current gear.
     */
    buildGearLever()
    {
        const { black, metal } = this.materials

        this.gearLever = {
            pivot: new THREE.Vector3(0.2, - 0.025, 0.68),
            angle: GEAR_TILT,
            heldAngle: null, // set by the driver while a hand moves it
            gear: 'D'
        }

        const group = new THREE.Group()
        group.position.copy(this.gearLever.pivot)
        this.group.add(group)
        this.gearLever.group = group

        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.085, 10), metal)
        stick.rotation.x = Math.PI * 0.5
        stick.position.z = 0.0425
        group.add(stick)

        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.024, 18, 14), black)
        knob.position.z = 0.092
        group.add(knob)
        this.gearLever.knob = knob

        const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.028, 0.016, 16), black)
        boot.rotation.x = Math.PI * 0.5
        boot.position.copy(this.gearLever.pivot)
        boot.position.z += 0.008
        this.group.add(boot)

        // Gate plate: the slot under the lever, D (front) and R (back) on the
        // driver's side of it so the tilted knob never covers them
        const PLATE_WIDTH = 0.09 // meters
        const SLOT = 0.68 // slot position across the plate (0 = driver's side)
        this.gearPlate = new XRPanel({
            renderer: this.app.renderer,
            width: PLATE_WIDTH,
            height: 0.17,
            pixelsPerMeter: 2600,
            draw: (_context, _panel) =>
            {
                const width = _panel.canvas.width
                const height = _panel.canvas.height
                const gear = this.gearLever.gear
                _panel.roundRect(0, 0, width, height, 34, '#121010', 1)
                _panel.roundRect(width * SLOT - 10, height * 0.16, 20, height * 0.68, 10, '#2c2521', 1)
                _panel.text('D', width * 0.27, height * 0.2, 84, { align: 'center', color: gear === 'D' ? COLORS.accent : COLORS.muted, font: LABEL_FONT })
                _panel.text('R', width * 0.27, height * 0.8, 84, { align: 'center', color: gear === 'R' ? '#ff5a3c' : COLORS.muted, font: LABEL_FONT })
            }
        })

        // Flat on the console: text up = forward, left to right = driver's
        // right; shifted so the slot sits under the lever pivot
        const object = this.gearPlate.object
        object.matrixAutoUpdate = false
        const matrix = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, - 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1))
        const slotOffset = (SLOT - 0.5) * PLATE_WIDTH / this.app.scale
        matrix.setPosition(this.gearLever.pivot.x, this.gearLever.pivot.y + slotOffset, this.gearLever.pivot.z + 0.002)
        matrix.scale(new THREE.Vector3(1 / this.app.scale, 1 / this.app.scale, 1 / this.app.scale))
        object.matrix.copy(matrix)
        this.gearPlate.mesh.renderOrder = 4600
        this.group.add(object)
    }

    setGear(_gear)
    {
        if(_gear !== this.gearLever.gear)
        {
            this.gearLever.gear = _gear
            this.gearPlate.redraw()
        }
    }

    /**
     * Trim the original body behind the windshield while driving. The car
     * shares materials with the rest of the world, so its meshes get their
     * own clipped copies.
     */
    setExteriorClipping()
    {
        this.clipPlane = new THREE.Plane()
        this.exterior = []

        // The original mirrors sit below the new window line: replaced by
        // the cabin's own mirrors while driving
        const mirrors = ['shadeBlack_011', 'shadeBlack_023', 'shadeWhite_002001', 'shadeWhite_003001']
        this.hiddenWhileDriving = this.chassis.children.filter((_child) => mirrors.includes(_child.name))

        this.chassis.traverse((_child) =>
        {
            if(!_child.isMesh || this.isCockpit(_child) || !_child.material)
            {
                return
            }

            const original = _child.material
            const clipped = original.clone()

            // Matcap shader: keep sharing the live uniforms
            if(original.uniforms && original.uniforms.matcap)
            {
                clipped.uniforms.matcap = original.uniforms.matcap
                clipped.uniforms.uRevealProgress = original.uniforms.uRevealProgress
                clipped.uniforms.uMatcapFixed = matcapSharedUniforms.uMatcapFixed
                clipped.uniforms.uMatcapViewMatrix = matcapSharedUniforms.uMatcapViewMatrix
                clipped.clipping = true
            }

            // Plain materials (the yellow light bar) clip natively
            clipped.clippingPlanes = [this.clipPlane]

            this.exterior.push({ mesh: _child, original, clipped })
        })
    }

    isCockpit(_object)
    {
        let node = _object
        while(node)
        {
            if(node === this.group)
            {
                return true
            }
            node = node.parent
        }
        return false
    }

    setHandsMode(_handsMode)
    {
        if(_handsMode !== this.handsMode)
        {
            this.handsMode = _handsMode
            this.screen.redraw()
        }
    }

    setActive(_active)
    {
        this.group.visible = _active
        this.app.renderer.localClippingEnabled = _active

        for(const _item of this.exterior)
        {
            _item.mesh.material = _active ? _item.clipped : _item.original
        }

        for(const _mesh of this.hiddenWhileDriving)
        {
            _mesh.visible = !_active
        }

        if(_active)
        {
            this.update(0)
        }
    }

    update(_delta = 0)
    {
        const physicsCar = this.world.physics.car
        const controls = this.world.controls

        // Clip plane follows the car (keeps everything in front of CUT_X)
        this.chassis.updateMatrixWorld(true)
        const normal = new THREE.Vector3(1, 0, 0).transformDirection(this.chassis.matrixWorld)
        const point = new THREE.Vector3(CUT_X, 0, 0).applyMatrix4(this.chassis.matrixWorld)
        this.clipPlane.setFromNormalAndCoplanarPoint(normal, point)

        // Steering wheel follows the front wheels
        // Hands on the wheel drive its rotation directly (no sliding on the rim)
        this.wheelSpin.rotation.x = this.handWheelAngle !== null ? this.handWheelAngle : physicsCar.steering * 2.6

        // Gear lever: follows the hand while held, otherwise settles in its gate
        const lever = this.gearLever
        if(lever.heldAngle !== null)
        {
            lever.angle = lever.heldAngle
        }
        else
        {
            const rest = lever.gear === 'R' ? - GEAR_TILT : GEAR_TILT
            lever.angle = _delta > 0 ? lever.angle + (rest - lever.angle) * Math.min(1, _delta * 14) : rest
        }
        lever.group.rotation.y = lever.angle // + tilts the knob forward

        // Speedometer (redrawn at most 10 times per second, only on change)
        const now = performance.now()
        if(now - this.speed.lastDraw > 100)
        {
            this.speed.value = physicsCar.speed * 1000 * this.app.scale * 3.6
            this.speed.gear = controls.actions.down && !physicsCar.goingForward ? 'R' : (this.speed.value < 1 && !controls.actions.up ? 'N' : 'D')
            this.speed.boost = controls.actions.boost && controls.actions.up

            const key = `${Math.round(this.speed.value)}_${this.speed.gear}_${this.speed.boost}`
            if(key !== this.speed.key)
            {
                this.speed.key = key
                this.speedometer.redraw()
            }
            this.speed.lastDraw = now
        }
    }
}
