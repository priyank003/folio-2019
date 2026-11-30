import * as THREE from 'three'
import CANNON from 'cannon'

import XRConfig from './XRConfig.js'
import XRCockpit, { GEAR_TILT_MAX } from './XRCockpit.js'
import { deadzone } from './XRInput.js'

const angleDelta = (_a, _b) =>
{
    let delta = (_b - _a) % (Math.PI * 2)
    if(delta > Math.PI) delta -= Math.PI * 2
    if(delta < - Math.PI) delta += Math.PI * 2
    return delta
}

/**
 * In the car, first person, seated.
 *
 * Comfort: the view follows the car's position and heading but never its
 * pitch, roll or suspension bounce (stable horizon), the car body and wheel
 * stay in view as a cockpit frame, and the vignette tightens on hard turns.
 *
 * Views (right stick click cycles them):
 * - cockpit: first person in the cabin
 * - chase: behind and above the car, following its heading
 * - top: bird's-eye view at the website's original angle, so the text
 *   written on the ground reads upright. Right stick orbits (45° snaps) and
 *   zooms in the outside views.
 *
 * Right trigger: gas    Left trigger: brake / reverse    Left stick: steer
 * Right grip: boost     Left grip: handbrake             B: horn
 * A: interact           X: recenter                       Y: get out
 * Left stick click: flip the car back on its wheels
 */
const VIEWS = ['cockpit', 'chase', 'top']
const VIEW_NAMES = { cockpit: 'Cockpit view', chase: 'Chase view', top: 'Top-down view' }
const ORBIT_STEP = Math.PI / 4
const TOP_ELEVATION = THREE.MathUtils.degToRad(34)
const ZOOM_LIMITS = { chase: [0.6, 2.2], top: [0.45, 1.9] }
export default class XRDriver
{
    constructor(_options)
    {
        this.app = _options.app
        this.enabled = false

        this.seat = new THREE.Vector3(XRConfig.seat.x, XRConfig.seat.y, XRConfig.seat.z)
        this.recentered = { position: new THREE.Vector3(0, 1.2, 0), yaw: 0 }
        this.smoothedYaw = 0
        this.smoothedZ = 0
        this.previousYaw = 0
        this.previousSpeed = 0
        this.driveTime = 0
        this.gear = 'D' // hand tracking: drive / reverse (gear lever or wrist menu)
        this.handWheel = { angle: 0, holds: { left: null, right: null } }
        this.handLever = { hand: null, startHand: 0, startLever: 0 }
        this.handsOffSince = null

        // Outside views
        this.view = 'cockpit'
        this.camera = {
            follow: new THREE.Vector3(),
            eye: new THREE.Vector3(),
            previousEye: new THREE.Vector3(),
            yaw: 0,
            previousBaseYaw: 0,
            orbit: 0,
            orbitLatched: false,
            zoom: { chase: 1, top: 1 },
            hasPrevious: false
        }
    }

    get world()
    {
        return this.app.world
    }

    enable()
    {
        const chassis = this.world.car.chassis.object
        this.enabled = true
        this.smoothedYaw = this.carYaw()
        this.previousYaw = this.smoothedYaw
        this.smoothedZ = chassis.position.z + this.seat.z
        this.recenter()

        this.ensureCockpit()
        this.applyView()
        this.gear = 'D' // every ride starts in drive

        if(this.view !== 'cockpit')
        {
            this.app.menu.toast(`${VIEW_NAMES[this.view]}  ·  R-stick: orbit & zoom  ·  click: next view`)
        }

        this.world.subject.override = null
        this.world.controls.analog.active = true
    }

    disable()
    {
        this.enabled = false
        const controls = this.world.controls
        controls.analog.active = false
        controls.analog.steer = 0
        controls.actions.up = false
        controls.actions.down = false
        controls.actions.left = false
        controls.actions.right = false
        controls.actions.boost = false
        controls.actions.brake = false

        if(this.cockpit)
        {
            this.cockpit.setActive(false)
            this.cockpit.handWheelAngle = null
            this.cockpit.gearLever.heldAngle = null
        }
        this.handLever.hand = null
        this.handsOffSince = null
        this.setHandsOffBrake(false)

        this.handWheel.angle = 0
        this.handWheel.holds.left = null
        this.handWheel.holds.right = null

        this.app.comfort.target = 0
    }

    /**
     * Map the player's current head to the driver's eye, facing forward
     */
    recenter()
    {
        this.recentered.position.copy(this.app.head.localPosition)
        this.recentered.yaw = this.app.headLocalYaw()
    }

    carYaw()
    {
        const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(this.world.car.chassis.object.quaternion)
        return Math.atan2(forward.y, forward.x)
    }

    /**
     * Car interior (dashboard, windshield, doors, roof, seats, mirrors)
     */
    ensureCockpit()
    {
        if(this.cockpit)
        {
            return
        }

        this.cockpit = new XRCockpit({ app: this.app, seat: this.seat })

        // Bumps you can feel
        this.world.physics.car.chassis.body.addEventListener('collide', (_event) =>
        {
            if(!this.enabled)
            {
                return
            }

            const strength = Math.min(1, Math.abs(_event.contact.getImpactVelocityAlongNormal()) / 6)
            if(strength > 0.15)
            {
                this.app.input.left.pulse(strength, 60)
                this.app.input.right.pulse(strength, 60)
            }
        })
    }

    preUpdate(_delta)
    {
        if(!this.enabled)
        {
            return
        }

        const app = this.app
        const left = app.input.left
        const right = app.input.right
        const controls = this.world.controls

        // Pedals (analog)
        const gas = right.value('trigger')
        const brake = left.value('trigger')

        controls.analog.active = true
        controls.actions.left = false
        controls.actions.right = false

        if(gas > 0.05 && gas >= brake)
        {
            controls.actions.up = true
            controls.actions.down = false
            controls.analog.power = 0.35 + 0.65 * gas
        }
        else if(brake > 0.05)
        {
            controls.actions.up = false
            controls.actions.down = true
            controls.analog.power = 0.35 + 0.65 * brake
        }
        else
        {
            controls.actions.up = false
            controls.actions.down = false
        }

        // Steering on the left stick (the right stick drives the camera)
        controls.analog.steer = deadzone(left.stick.x, 0.12)

        // Views
        if(right.down('thumbstick'))
        {
            this.cycleView()
        }

        if(this.view !== 'cockpit')
        {
            const camera = this.camera
            const orbitX = right.stick.x

            if(!camera.orbitLatched && Math.abs(orbitX) > 0.7)
            {
                camera.orbitLatched = true
                camera.orbit -= Math.sign(orbitX) * ORBIT_STEP
                right.pulse(0.15, 15)
            }
            else if(camera.orbitLatched && Math.abs(orbitX) < 0.3)
            {
                camera.orbitLatched = false
            }

            // Push forward to zoom in, pull back to zoom out
            const zoomInput = deadzone(right.stick.y, 0.2)
            if(zoomInput !== 0)
            {
                const [min, max] = ZOOM_LIMITS[this.view]
                camera.zoom[this.view] = THREE.MathUtils.clamp(camera.zoom[this.view] * Math.exp(zoomInput * _delta * 0.9), min, max)
            }
        }

        controls.actions.boost = right.pressed.squeeze
        controls.actions.brake = left.pressed.squeeze

        // Buttons
        if(right.down('b'))
        {
            this.world.car.honk()
        }

        if(right.down('a'))
        {
            app.interactWithCurrentArea()
        }

        if(left.down('a'))
        {
            this.recenter()
        }

        if(left.down('thumbstick'))
        {
            this.flip()
        }

        if(left.down('b'))
        {
            app.exitCar()
        }

        // Hand tracking overrides pedals and steering
        const handGas = this.updateHands(_delta)

        // Reverse is capped (hands and controllers): backing up fast in a
        // headset is disorienting
        if(controls.actions.down && !this.world.physics.car.goingForward && this.speedKmh() > XRConfig.reverseMaxKmh)
        {
            controls.actions.down = false
        }

        // Learnt the controls? Hide the dashboard hints
        if(gas > 0.1 || handGas > 0)
        {
            this.driveTime += _delta
            if(this.driveTime > 14 && this.cockpit.screen.visible)
            {
                this.cockpit.screen.setVisible(false)
            }
        }
    }

    postUpdate(_delta)
    {
        if(!this.enabled)
        {
            return
        }

        if(this.view !== 'cockpit')
        {
            this.updateOutsideView(_delta)
            return
        }

        const app = this.app
        const chassis = this.world.car.chassis.object

        // Heading only (no pitch / roll), lightly smoothed against jitter
        const yaw = this.carYaw()
        this.smoothedYaw += angleDelta(this.smoothedYaw, yaw) * (1 - Math.exp(- _delta * 30))

        // Height filtered so suspension bounce never reaches the eyes
        const targetZ = chassis.position.z + this.seat.z
        this.smoothedZ += (targetZ - this.smoothedZ) * (1 - Math.exp(- _delta * XRConfig.carHeightSmoothing))

        const cos = Math.cos(this.smoothedYaw)
        const sin = Math.sin(this.smoothedYaw)
        const seatX = chassis.position.x + this.seat.x * cos - this.seat.y * sin
        const seatY = chassis.position.y + this.seat.x * sin + this.seat.y * cos

        // Rig: recentered head sits on the driver's eye, facing the road
        app.setYaw(this.smoothedYaw - this.recentered.yaw)
        const offset = this.recentered.position.clone().multiplyScalar(1 / app.scale).applyQuaternion(app.rig.quaternion)
        app.rig.position.set(seatX - offset.x, seatY - offset.y, this.smoothedZ - offset.z)
        app.rig.updateMatrixWorld(true)

        // Steering wheel, speedometer, body trim
        this.cockpit.update(_delta)

        // Comfort vignette: turning rate + acceleration + high speed
        const yawRate = Math.abs(angleDelta(this.previousYaw, yaw)) / _delta
        this.previousYaw = yaw

        const speed = this.world.physics.car.speed * 1000 * app.scale // m/s
        const acceleration = Math.abs(speed - this.previousSpeed) / _delta
        this.previousSpeed = speed

        const intensity = yawRate * 0.35 + acceleration * 0.025 + Math.max(0, speed - 9) * 0.02
        app.comfort.target = Math.min(1, intensity) * app.comfortLevel
    }

    /**
     * Views
     */
    applyView()
    {
        const cockpit = this.view === 'cockpit'
        const car = this.world.car.position
        const camera = this.camera

        this.cockpit.setActive(cockpit)
        this.cockpit.screen.setVisible(cockpit && this.driveTime < 14)

        camera.follow.set(car.x, car.y, 0)
        camera.yaw = this.carYaw()
        camera.previousBaseYaw = camera.yaw
        camera.hasPrevious = false

        // Cockpit smoothing restarts from the current car state
        const chassis = this.world.car.chassis.object
        this.smoothedYaw = this.carYaw()
        this.previousYaw = this.smoothedYaw
        this.smoothedZ = chassis.position.z + this.seat.z
    }

    cycleView()
    {
        const next = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]

        this.app.comfort.blink(() =>
        {
            this.view = next
            this.camera.orbit = 0
            this.applyView()

            const hint = next === 'cockpit' ? 'R-stick click: next view' : 'R-stick: orbit & zoom  ·  click: next view'
            this.app.menu.toast(`${VIEW_NAMES[next]}  ·  ${hint}`)
        }, 120)
    }

    /**
     * The website's camera direction: floor text is written to be read
     * from this angle
     */
    get topYaw()
    {
        const angle = this.app.desktopCamera.angle.items.default
        return Math.atan2(- angle.y, - angle.x)
    }

    updateOutsideView(_delta)
    {
        const app = this.app
        const camera = this.camera
        const car = this.world.car.position
        const top = this.view === 'top'

        // Follow the car on the ground (smoothed, no bounce)
        const followEasing = 1 - Math.exp(- _delta * (top ? 5 : 9))
        camera.follow.x += (car.x - camera.follow.x) * followEasing
        camera.follow.y += (car.y - camera.follow.y) * followEasing

        // Chase turns with the car (gently), top-down keeps the website's angle
        let baseYaw = this.topYaw
        if(!top)
        {
            camera.yaw += angleDelta(camera.yaw, this.carYaw()) * (1 - Math.exp(- _delta * 2.5))
            baseYaw = camera.yaw
        }
        const yaw = baseYaw + camera.orbit

        let horizontal = 0
        let height = 0
        if(top)
        {
            const distance = 14 * camera.zoom.top
            horizontal = distance * Math.cos(TOP_ELEVATION)
            height = distance * Math.sin(TOP_ELEVATION)
        }
        else
        {
            horizontal = 4.2 * camera.zoom.chase
            height = 2.0 * camera.zoom.chase
        }

        camera.eye.set(
            camera.follow.x - Math.cos(yaw) * horizontal,
            camera.follow.y - Math.sin(yaw) * horizontal,
            height
        )

        // Rig: recentered head lands on the camera eye, facing the car
        app.setYaw(yaw - this.recentered.yaw)
        const offset = this.recentered.position.clone().multiplyScalar(1 / app.scale).applyQuaternion(app.rig.quaternion)
        app.rig.position.set(camera.eye.x - offset.x, camera.eye.y - offset.y, camera.eye.z - offset.z)
        app.rig.updateMatrixWorld(true)

        // Comfort vignette from the camera motion (snap orbits excluded)
        if(camera.hasPrevious)
        {
            const speed = camera.eye.distanceTo(camera.previousEye) / _delta * app.scale
            const yawRate = Math.abs(angleDelta(camera.previousBaseYaw, baseYaw)) / _delta
            const intensity = speed * (top ? 0.012 : 0.02) + yawRate * 0.3
            app.comfort.target = Math.min(1, intensity) * app.comfortLevel
        }

        camera.previousEye.copy(camera.eye)
        camera.previousBaseYaw = baseYaw
        camera.hasPrevious = true
    }

    /**
     * Hand tracking driving.
     * Cockpit: hold the wheel (fist or pinch on the rim) and turn it; hands
     * on the wheel = gas. The gear lever on the console picks D (forward) or
     * R (back); the wrist menu has a Gear button too.
     * Chase / top-down: no wheel in reach, two fists act as one.
     * Hands off the wheel (no fists outside) = brake.
     * Returns the gas amount (0..1).
     */
    updateHands(_delta)
    {
        const hands = this.app.hands
        const controls = this.world.controls
        const wheel = this.handWheel
        const WHEEL_MAX = 0.53 * 2.6 // wheel turns 2.6x the front wheels

        this.cockpit.setHandsMode(hands.anyTracked)
        this.cockpit.setGear(this.gear)

        if(!hands.anyTracked)
        {
            wheel.holds.left = null
            wheel.holds.right = null
            this.cockpit.handWheelAngle = null
            this.releaseGearLever()
            this.handsOffSince = null
            this.setHandsOffBrake(false)
            return 0
        }

        let held = 0
        let steer = 0

        if(this.view === 'cockpit')
        {
            this.updateGearLever(hands)
            this.cockpit.setGear(this.gear)

            const geometry = this.getWheelGeometry()

            for(const _key of ['left', 'right'])
            {
                const hand = hands.hand(_key)

                if(!hand.tracked || !hand.grabbing || this.handLever.hand === _key)
                {
                    wheel.holds[_key] = null
                    continue
                }

                const point = hand.fist ? hand.palmCenter : hand.pinchPoint
                let hold = wheel.holds[_key]

                if(!hold)
                {
                    const angle = hand.grabDown ? this.wheelAngleOf(point, geometry, true) : null
                    if(angle === null)
                    {
                        continue
                    }

                    hold = wheel.holds[_key] = { start: angle, current: angle, base: wheel.angle }
                    this.app.input.hand(_key).pulse(0.3, 20)
                }

                hold.current = this.wheelAngleOf(point, geometry, false)
                held++
            }

            if(held > 0)
            {
                let sum = 0
                for(const _key of ['left', 'right'])
                {
                    const hold = wheel.holds[_key]
                    if(hold)
                    {
                        sum += hold.base + angleDelta(hold.start, hold.current)
                    }
                }
                wheel.angle = THREE.MathUtils.clamp(sum / held, - WHEEL_MAX, WHEEL_MAX)
            }
            else
            {
                // Released: the wheel springs back to center
                wheel.angle *= 1 - Math.min(1, _delta * 4)
            }

            this.cockpit.handWheelAngle = wheel.angle
            steer = wheel.angle / WHEEL_MAX
        }
        else
        {
            this.cockpit.handWheelAngle = null
            this.releaseGearLever()
            const left = hands.left
            const right = hands.right
            const leftOn = left.tracked && left.grabbing
            const rightOn = right.tracked && right.grabbing
            held = (leftOn ? 1 : 0) + (rightOn ? 1 : 0)

            if(leftOn && rightOn)
            {
                // Like turning an invisible wheel: right hand lower = right turn
                const between = right.palmCenter.clone().sub(left.palmCenter)
                const yaw = this.app.headWorldYaw()
                const lateral = new THREE.Vector3(Math.sin(yaw), - Math.cos(yaw), 0)
                const roll = Math.atan2(between.z, between.dot(lateral))
                steer = - roll / 0.7
            }
        }

        controls.analog.steer = THREE.MathUtils.clamp(steer, - 1, 1)

        if(held > 0)
        {
            this.handsOffSince = null
            this.setHandsOffBrake(false)
            controls.actions.brake = false
            controls.analog.power = held >= 2 ? 1 : 0.7
            controls.actions.up = this.gear === 'D'
            controls.actions.down = this.gear === 'R'
            return controls.analog.power
        }

        // Hands off the wheel: brake, after a short grace so that moving a
        // hand to another spot on the rim (or to the gear lever) never jolts.
        // It follows a steady slowdown (about 2.5 s from 50 km/h, the same at
        // any frame rate): a hard stop in a headset is a lurch
        const now = performance.now()
        if(this.handsOffSince === null)
        {
            this.handsOffSince = now
            this.brakeFrom = null
        }
        const elapsed = (now - this.handsOffSince - 300) / 1000
        let braking = false
        if(elapsed > 0)
        {
            const kmh = this.speedKmh()
            if(this.brakeFrom === null)
            {
                this.brakeFrom = kmh
            }
            const planned = Math.max(0, this.brakeFrom - XRConfig.handsOffBrakeDecel * elapsed)
            braking = kmh > planned || kmh < 3 // and hold it once stopped
        }
        this.setHandsOffBrake(braking)
        controls.actions.brake = braking

        controls.actions.up = false
        controls.actions.down = false
        return 0
    }

    speedKmh()
    {
        return this.world.physics.car.speed * 1000 * this.app.scale * 3.6
    }

    setHandsOffBrake(_active)
    {
        const options = this.world.physics.car.options
        if(this.normalBrakeStrength === undefined)
        {
            this.normalBrakeStrength = options.controlsBrakeStrength
        }
        options.controlsBrakeStrength = _active ? this.normalBrakeStrength * XRConfig.handsOffBrakeRatio : this.normalBrakeStrength
    }

    /**
     * Gear lever (cockpit, hand tracking): grab the knob with a fist or a
     * pinch, push it forward for D, pull it back for R. It follows the hand
     * around its pivot, switches gear as it passes the middle, and drops
     * into the closest gate when released.
     */
    updateGearLever(_hands)
    {
        const lever = this.handLever
        const gearLever = this.cockpit.gearLever

        // Pick it up (closer than the wheel rim, so it wins when both are in reach)
        if(!lever.hand)
        {
            const knob = gearLever.knob.getWorldPosition(new THREE.Vector3())

            for(const _key of ['right', 'left'])
            {
                const hand = _hands.hand(_key)
                if(!hand.tracked || !hand.grabDown || this.handWheel.holds[_key])
                {
                    continue
                }

                const point = hand.fist ? hand.palmCenter : hand.pinchPoint
                if(point.distanceTo(knob) * this.app.scale < 0.08)
                {
                    lever.hand = _key
                    lever.startHand = this.leverAngleOf(point)
                    lever.startLever = gearLever.angle
                    this.app.input.hand(_key).pulse(0.3, 20)
                    break
                }
            }
        }

        if(!lever.hand)
        {
            return
        }

        const hand = _hands.hand(lever.hand)
        if(!hand.tracked || !hand.grabbing)
        {
            this.releaseGearLever()
            return
        }

        const point = hand.fist ? hand.palmCenter : hand.pinchPoint
        const angle = THREE.MathUtils.clamp(lever.startLever + angleDelta(lever.startHand, this.leverAngleOf(point)), - GEAR_TILT_MAX, GEAR_TILT_MAX)
        gearLever.heldAngle = angle

        // Through the middle (with a little hysteresis): the gear changes now
        if(angle > 0.1 && this.gear !== 'D')
        {
            this.gear = 'D'
            this.app.input.hand(lever.hand).pulse(0.5, 30)
        }
        else if(angle < - 0.1 && this.gear !== 'R')
        {
            this.gear = 'R'
            this.app.input.hand(lever.hand).pulse(0.5, 30)
        }
    }

    releaseGearLever()
    {
        const gearLever = this.cockpit && this.cockpit.gearLever
        if(!this.handLever.hand || !gearLever)
        {
            return
        }

        // Drops into the closest gate
        this.gear = gearLever.angle >= 0 ? 'D' : 'R'
        gearLever.heldAngle = null
        this.handLever.hand = null
    }

    /**
     * Angle of a point around the gear lever pivot (+ = forward)
     */
    leverAngleOf(_point)
    {
        const local = this.cockpit.group.worldToLocal(_point.clone()).sub(this.cockpit.gearLever.pivot)
        return Math.atan2(local.x, local.z)
    }

    getWheelGeometry()
    {
        const wheel = this.cockpit.wheel
        wheel.updateWorldMatrix(true, false)

        const center = new THREE.Vector3().setFromMatrixPosition(wheel.matrixWorld)
        const axis = new THREE.Vector3(1, 0, 0).transformDirection(wheel.matrixWorld)
        const up = new THREE.Vector3(0, 0, 1).transformDirection(wheel.matrixWorld)
        const side = new THREE.Vector3().crossVectors(axis, up)

        return { center, axis, up, side, radius: 0.18 / this.app.scale, reach: 0.1 / this.app.scale }
    }

    /**
     * Angle of a hand around the wheel axis, or null when out of reach
     */
    wheelAngleOf(_point, _geometry, _requireReach)
    {
        const offset = _point.clone().sub(_geometry.center)
        const axial = offset.dot(_geometry.axis)
        const planar = offset.addScaledVector(_geometry.axis, - axial)
        const radial = planar.length()

        if(_requireReach && (Math.abs(axial) > _geometry.reach || Math.abs(radial - _geometry.radius) > _geometry.reach))
        {
            return null
        }

        return Math.atan2(planar.dot(_geometry.side), planar.dot(_geometry.up))
    }

    toggleGear()
    {
        this.gear = this.gear === 'D' ? 'R' : 'D'
    }

    /**
     * Put the car back on its wheels where it is
     */
    flip()
    {
        const body = this.world.physics.car.chassis.body
        const yaw = this.carYaw()
        body.position.z += 1.2
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), yaw)
        body.velocity.setZero()
        body.angularVelocity.setZero()
        body.wakeUp()
    }

    /**
     * Free spot next to the driver door (left), else right, else behind
     */
    findExitPosition()
    {
        const car = this.world.car
        const yaw = this.carYaw()
        const physicsWorld = this.world.physics.world
        const center = car.position
        const candidates = [
            new THREE.Vector2(- Math.sin(yaw), Math.cos(yaw)), // left
            new THREE.Vector2(Math.sin(yaw), - Math.cos(yaw)), // right
            new THREE.Vector2(- Math.cos(yaw), - Math.sin(yaw)) // behind
        ]
        const result = new CANNON.RaycastResult()
        const distance = 1.55

        for(const _direction of candidates)
        {
            result.reset()
            const from = new CANNON.Vec3(center.x, center.y, 0.5)
            const to = new CANNON.Vec3(center.x + _direction.x * (distance + 0.4), center.y + _direction.y * (distance + 0.4), 0.5)
            physicsWorld.raycastClosest(from, to, { collisionFilterMask: 1, skipBackfaces: true }, result)

            const blocked = result.hasHit && result.body !== this.world.physics.car.chassis.body
            if(!blocked)
            {
                return { x: center.x + _direction.x * distance, y: center.y + _direction.y * distance, yaw }
            }
        }

        return { x: center.x + candidates[0].x * distance, y: center.y + candidates[0].y * distance, yaw }
    }
}
