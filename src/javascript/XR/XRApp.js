import * as THREE from 'three'
import CANNON from 'cannon'
import { Howler } from 'howler'
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js'
import { XRHandModelFactory } from 'three/examples/jsm/webxr/XRHandModelFactory.js'

import XRConfig from './XRConfig.js'
import XRInput from './XRInput.js'
import XREnvironment from './XREnvironment.js'
import XRComfort from './XRComfort.js'
import XRMenu from './XRMenu.js'
import XRPointer from './XRPointer.js'
import XRGrab from './XRGrab.js'
import XRWalker from './XRWalker.js'
import XRDriver from './XRDriver.js'
import XRPerformance from './XRPerformance.js'
import XRHands from './XRHands.js'
import XRHandMenu from './XRHandMenu.js'
import XRDoors from './XRDoors.js'
import { matcapSharedUniforms } from '../Materials/Matcap.js'
import { setLinkHandler } from '../Utils/openLink.js'

const AXIS_X = new THREE.Vector3(1, 0, 0)
const AXIS_Z = new THREE.Vector3(0, 0, 1)
// VR space is Y-up, the world is Z-up: rotate the rig +90° around X
const BASE_QUATERNION = new THREE.Quaternion().setFromAxisAngle(AXIS_X, Math.PI * 0.5)

const SETTINGS_KEY = 'folio-vr-settings'

/**
 * Meta Quest VR mode for the folio.
 *
 * Coordinate spaces
 * - World: the original Z-up space in world units (physics lives here)
 * - Rig: VR tracking space (Y-up meters). The rig is a child of the scene
 *   with a +90° X rotation and a 1 / worldScale scale, so everything parented
 *   to it (camera, controllers) lands directly in world units.
 */
export default class XRApp
{
    constructor(_options)
    {
        this.application = _options.application
        this.config = _options.config
        this.renderer = _options.renderer
        this.scene = _options.scene
        this.time = _options.time
        this.world = _options.world
        this.resources = _options.resources
        this.desktopCamera = _options.camera

        this.scale = XRConfig.worldScale
        this.isPresenting = false
        this.session = null
        this.mode = 'foot' // 'foot' | 'car'
        this.hasSpawned = false
        this.lastFrameTime = 0
        this.delta = 1 / 90

        this.renderer.xr.enabled = true

        this.setSettings()
        this.setRig()
        this.setHead()
        this.setControllers()
        this.setHandObjects()

        this.input = new XRInput()
        this.hands = new XRHands({ app: this })
        this.environment = new XREnvironment({ scene: this.scene, renderer: this.renderer, resources: this.resources, world: this.world })
        this.comfort = new XRComfort({ scene: this.scene })
        this.menu = new XRMenu({ app: this })
        this.pointer = new XRPointer({ app: this })
        this.grab = new XRGrab({ app: this })
        this.walker = new XRWalker({ app: this })
        this.driver = new XRDriver({ app: this })
        this.performance = new XRPerformance({ app: this })
        this.handMenu = new XRHandMenu({ app: this })
        this.doors = new XRDoors({ app: this })

        setLinkHandler((_href) =>
        {
            if(!this.isPresenting)
            {
                return false
            }

            this.menu.confirmLink(_href)
            return true
        })

        this.setButton()
    }

    /**
     * Settings (per viewer convenience, kept in localStorage when available)
     */
    setSettings()
    {
        this.settings = { comfort: 'low', turning: 'snap', height: 'standing', seenMenu: false }

        try
        {
            const saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY))
            if(saved)
            {
                Object.assign(this.settings, saved)
            }
        }
        catch(_error) {}
    }

    saveSettings()
    {
        try
        {
            window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
        }
        catch(_error) {}
    }

    get comfortLevel()
    {
        return XRConfig.vignetteLevels[this.settings.comfort] || 0
    }

    /**
     * Rig and camera
     */
    setRig()
    {
        this.rig = new THREE.Group()
        this.rig.name = 'xrRig'
        this.rig.scale.setScalar(1 / this.scale)
        this.yaw = 0
        this.setYaw(0)
        this.scene.add(this.rig)

        // Near / far are in meters (the XR projection is in tracking space)
        this.camera = new THREE.PerspectiveCamera(70, 1, XRConfig.near, XRConfig.far)
        this.rig.add(this.camera)
    }

    setYaw(_yaw)
    {
        this.yaw = _yaw
        this.rig.quaternion.setFromAxisAngle(AXIS_Z, _yaw).multiply(BASE_QUATERNION)
        this.rig.updateMatrixWorld(true)
    }

    /**
     * Head pose, read from the XR frame each update (tracking space, meters)
     */
    setHead()
    {
        this.head = {}
        this.head.localPosition = new THREE.Vector3(0, 1.6, 0)
        this.head.localQuaternion = new THREE.Quaternion()
        this.head.worldPosition = new THREE.Vector3()
        this.head.forward = new THREE.Vector3()
        this.head.valid = false
    }

    readHead(_frame)
    {
        const referenceSpace = this.renderer.xr.getReferenceSpace()
        const pose = _frame && referenceSpace ? _frame.getViewerPose(referenceSpace) : null

        if(pose)
        {
            const { position, orientation } = pose.transform
            this.head.localPosition.set(position.x, position.y, position.z)
            this.head.localQuaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
            this.head.valid = true
        }

        this.updateHeadWorld()
    }

    updateHeadWorld()
    {
        this.rig.updateMatrixWorld(true)
        this.head.worldPosition.copy(this.head.localPosition).applyMatrix4(this.rig.matrixWorld)

        const yaw = this.headWorldYaw()
        this.head.forward.set(Math.cos(yaw), Math.sin(yaw), 0)
    }

    /**
     * Head yaw expressed in world space when the rig yaw is 0
     */
    headLocalYaw()
    {
        const forward = new THREE.Vector3(0, 0, - 1).applyQuaternion(this.head.localQuaternion)
        // Rig base rotation maps local (x, y, z) to world (x, -z, y)
        return Math.atan2(- forward.z, forward.x)
    }

    headWorldYaw()
    {
        return this.yaw + this.headLocalYaw()
    }

    /**
     * Move the rig so the head lands on a world XY position, optionally
     * facing a world yaw. Z is left to the caller.
     */
    placeHead(_x, _y, _yaw = null, _localPosition = this.head.localPosition)
    {
        if(_yaw !== null)
        {
            this.setYaw(_yaw - this.headLocalYaw())
        }

        const offset = _localPosition.clone().multiplyScalar(1 / this.scale).applyQuaternion(this.rig.quaternion)
        this.rig.position.x = _x - offset.x
        this.rig.position.y = _y - offset.y
        this.rig.updateMatrixWorld(true)
        this.updateHeadWorld()

        return offset
    }

    /**
     * Rotate the rig around the head (snap / smooth turn)
     */
    turn(_angle)
    {
        this.updateHeadWorld()
        const head = this.head.worldPosition.clone()
        const fromHead = this.rig.position.clone().sub(head).applyAxisAngle(AXIS_Z, _angle)

        this.setYaw(this.yaw + _angle)
        this.rig.position.x = head.x + fromHead.x
        this.rig.position.y = head.y + fromHead.y
        this.rig.updateMatrixWorld(true)
        this.updateHeadWorld()
    }

    /**
     * Controllers: target ray spaces (pointing) and grip spaces (holding),
     * all parented to the rig. Models come from the WebXR input profiles.
     */
    setControllers()
    {
        this.controllers = { left: null, right: null }
        const modelFactory = new XRControllerModelFactory()

        // The world is unlit (matcaps); the controller models use standard
        // materials and need light. These lights only affect them.
        const hemisphere = new THREE.HemisphereLight(0xfff3e6, 0xb5603a, 2.2)
        const sun = new THREE.DirectionalLight(0xffffff, 1.6)
        sun.position.set(0.4, 1, 0.6)
        this.rig.add(hemisphere, sun)

        for(let i = 0; i < 2; i++)
        {
            const ray = this.renderer.xr.getController(i)
            const grip = this.renderer.xr.getControllerGrip(i)
            this.rig.add(ray)
            this.rig.add(grip)

            grip.add(modelFactory.createControllerModel(grip))

            const entry = { ray, grip, source: null, handedness: null }

            ray.addEventListener('connected', (_event) =>
            {
                entry.source = _event.data
                entry.handedness = _event.data.handedness
                entry.isHand = !!_event.data.hand

                // Hand tracking: show the hand mesh, not a controller model
                grip.visible = !entry.isHand

                if(entry.handedness === 'left' || entry.handedness === 'right')
                {
                    this.controllers[entry.handedness] = entry
                }
            })

            ray.addEventListener('disconnected', () =>
            {
                if(entry.handedness && this.controllers[entry.handedness] === entry)
                {
                    this.controllers[entry.handedness] = null
                }

                entry.source = null
            })
        }
    }

    /**
     * Tracked hands (hand-tracking feature): joint groups + hand meshes,
     * parented to the rig like the controllers
     */
    setHandObjects()
    {
        this.handObjects = { left: null, right: null }
        const handFactory = new XRHandModelFactory()

        for(let i = 0; i < 2; i++)
        {
            const hand = this.renderer.xr.getHand(i)
            this.rig.add(hand)
            hand.add(handFactory.createHandModel(hand, 'mesh'))

            hand.addEventListener('connected', (_event) =>
            {
                const handedness = _event.data.handedness
                if(handedness === 'left' || handedness === 'right')
                {
                    this.handObjects[handedness] = hand
                }
            })

            hand.addEventListener('disconnected', () =>
            {
                for(const _key in this.handObjects)
                {
                    if(this.handObjects[_key] === hand)
                    {
                        this.handObjects[_key] = null
                    }
                }
            })
        }
    }

    /**
     * Enter VR button (HTML)
     */
    setButton()
    {
        this.button = document.querySelector('.js-vr-button')

        if(!this.button || !('xr' in navigator))
        {
            return
        }

        navigator.xr.isSessionSupported('immersive-vr').then((_supported) =>
        {
            if(!_supported)
            {
                return
            }

            this.button.hidden = false
            document.documentElement.classList.add('has-vr')

            const setReady = () =>
            {
                this.button.disabled = false
                this.button.querySelector('.js-vr-label').textContent = 'Enter VR'
            }

            const loader = this.resources.loader
            if(loader.toLoad > 0 && loader.loaded === loader.toLoad)
            {
                setReady()
            }
            else
            {
                this.resources.on('ready', setReady)
            }

            this.button.addEventListener('click', () =>
            {
                if(this.isPresenting)
                {
                    this.session.end()
                }
                else
                {
                    this.enter()
                }
            })
        }).catch(() => {})
    }

    async enter()
    {
        if(this.isPresenting || this.entering)
        {
            return
        }

        this.entering = true

        // Start the world (same as clicking "start" on the website)
        if(!this.world.car && this.world.startingScreen.area.active)
        {
            const area = this.world.startingScreen.area
            area.interact()

            // On the website the mouse hovers the area when clicking, which
            // lowers its fence afterwards; do it explicitly here
            area.out()
        }

        try
        {
            const session = await navigator.xr.requestSession('immersive-vr', {
                requiredFeatures: ['local-floor'],
                optionalFeatures: ['bounded-floor', 'hand-tracking']
            })

            // Output colors untouched, exactly like the website's pipeline
            this.desktopOutputColorSpace = this.renderer.outputColorSpace
            this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace

            this.renderer.xr.setReferenceSpaceType('local-floor')
            this.renderer.xr.setFramebufferScaleFactor(XRConfig.framebufferScale)
            await this.renderer.xr.setSession(session)
            this.renderer.xr.setFoveation(XRConfig.foveation)

            this.session = session
            this.onSessionStart()

            session.addEventListener('end', () => this.onSessionEnd(), { once: true })
        }
        catch(_error)
        {
            console.warn('[VR] Could not start the session', _error)
        }

        this.entering = false
    }

    onSessionStart()
    {
        this.isPresenting = true
        this.lastFrameTime = performance.now()

        // Quest 3: ask for 90 Hz when available (Quest Browser defaults to 72)
        if(this.session.supportedFrameRates && this.session.updateTargetFrameRate)
        {
            const rates = Array.from(this.session.supportedFrameRates)
            const rate = rates.includes(XRConfig.targetFrameRate) ? XRConfig.targetFrameRate : Math.max(...rates.filter((_rate) => _rate <= XRConfig.targetFrameRate))
            if(Number.isFinite(rate))
            {
                this.session.updateTargetFrameRate(rate).catch(() => {})
            }
        }

        // Recenter requests from the system (hold the Meta button)
        const referenceSpace = this.renderer.xr.getReferenceSpace()
        if(referenceSpace && referenceSpace.addEventListener)
        {
            referenceSpace.addEventListener('reset', () => this.onReferenceReset())
        }

        // Rendering setup
        this.desktopAutoClear = this.renderer.autoClear
        this.renderer.autoClear = true
        this.setFixedMatcap(true)
        this.environment.setActive(true)
        this.comfort.setActive(true)
        this.performance.setActive(true)

        if(Howler.ctx && Howler.ctx.state === 'suspended')
        {
            Howler.ctx.resume()
        }

        // The textures of objects created by world.start() need a frame
        window.setTimeout(() => this.environment.improveTextures(), 1500)

        this.button.classList.add('is-presenting')
        this.button.querySelector('.js-vr-label').textContent = 'Exit VR'

        // Spawn: standing near the start, watching the car drop in
        if(!this.hasSpawned)
        {
            this.hasSpawned = true
            this.spawnPending = true
        }
        else
        {
            this.restorePending = true
        }

        this.menu.setActive(true)
    }

    onSessionEnd()
    {
        this.isPresenting = false
        this.session = null

        if(this.mode === 'car')
        {
            this.driver.disable()
        }
        else
        {
            this.walker.disable()
        }

        this.grab.releaseAll()
        this.pointer.reset()
        this.menu.setActive(false)
        this.setFixedMatcap(false)
        this.environment.setActive(false)
        this.comfort.setActive(false)
        this.performance.setActive(false)

        this.world.subject.override = null
        this.renderer.autoClear = this.desktopAutoClear
        this.renderer.outputColorSpace = this.desktopOutputColorSpace

        this.button.classList.remove('is-presenting')
        this.button.querySelector('.js-vr-label').textContent = 'Enter VR'
    }

    onReferenceReset()
    {
        if(this.mode === 'car')
        {
            this.driver.recenter()
        }
    }

    /**
     * Matcap shading from the website's camera angle, independent of the head
     */
    setFixedMatcap(_fixed)
    {
        matcapSharedUniforms.uMatcapFixed.value = _fixed ? 1 : 0

        if(_fixed)
        {
            const angle = this.desktopCamera.angle.items.default
            const camera = new THREE.PerspectiveCamera()
            camera.up.set(0, 0, 1)
            camera.position.copy(angle)
            camera.lookAt(new THREE.Vector3())
            camera.updateMatrixWorld(true)
            matcapSharedUniforms.uMatcapViewMatrix.value.setFromMatrix4(camera.matrixWorldInverse)
        }
    }

    /**
     * Modes
     */
    spawn()
    {
        const spawn = XRSpawn
        this.mode = 'foot'
        this.walker.enable(spawn.x, spawn.y, spawn.yaw)
        this.spawnPending = false

        if(!this.settings.seenMenu)
        {
            this.menu.showMain()
        }
    }

    enterCar()
    {
        if(this.mode === 'car' || !this.world.car)
        {
            return
        }

        this.grab.releaseAll()
        this.comfort.blink(() =>
        {
            this.walker.disable()
            this.mode = 'car'
            this.driver.enable()
        })
    }

    exitCar()
    {
        if(this.mode !== 'car')
        {
            return
        }

        this.comfort.blink(() =>
        {
            const exit = this.driver.findExitPosition()
            this.driver.disable()
            this.mode = 'foot'
            this.walker.enable(exit.x, exit.y, exit.yaw)
        })
    }

    /**
     * Bring the car next to the player (easy navigation in a big world)
     */
    summonCar()
    {
        const car = this.world.physics && this.world.physics.car
        if(!car)
        {
            return
        }

        const yaw = this.headWorldYaw()
        const body = car.chassis.body
        const forward = new THREE.Vector3(Math.cos(yaw), Math.sin(yaw), 0)
        const start = this.walker.body.position
        let distance = 2.5 // inside the "get in" range so Y works right away

        // Shorten if something is in the way
        const from = new CANNON.Vec3(start.x, start.y, 0.6)
        const to = new CANNON.Vec3(start.x + forward.x * 4.5, start.y + forward.y * 4.5, 0.6)
        const result = new CANNON.RaycastResult()
        if(this.world.physics.world.raycastClosest(from, to, { collisionFilterMask: 1, skipBackfaces: true }, result) && result.hasHit)
        {
            distance = Math.max(1.6, Math.min(distance, result.distance - 1.4))
        }

        body.position.set(start.x + forward.x * distance, start.y + forward.y * distance, 1.6)
        body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), yaw)
        body.velocity.setZero()
        body.angularVelocity.setZero()
        body.wakeUp()

        this.world.sounds.play('carHorn1')
    }

    /**
     * Area (portfolio zones) the player or car stands in
     */
    getCurrentArea()
    {
        return this.world.areas.items.find((_area) => _area.active && _area.isIn) || null
    }

    interactWithCurrentArea()
    {
        const area = this.getCurrentArea()

        if(area)
        {
            area.interact()
            return true
        }

        return false
    }

    /**
     * Frame
     */
    preUpdate(_frame)
    {
        const now = performance.now()
        this.delta = Math.min(Math.max((now - this.lastFrameTime) / 1000, 0.001), 0.05)
        this.lastFrameTime = now

        this.input.update(this.session)
        this.readHead(_frame)
        this.hands.update(this.session)

        if(!this.world.car)
        {
            return
        }

        if(this.spawnPending && this.head.valid)
        {
            this.spawn()
        }

        if(this.restorePending && this.head.valid)
        {
            this.restorePending = false
            if(this.mode === 'car')
            {
                this.driver.enable()
            }
            else
            {
                const position = this.walker.body.position
                this.walker.enable(position.x, position.y, this.headWorldYaw())
            }
        }

        this.menu.preUpdate(this.delta)
        this.doors.update()

        if(this.mode === 'car')
        {
            this.driver.preUpdate(this.delta)
        }
        else
        {
            this.walker.preUpdate(this.delta)
            this.grab.preUpdate(this.delta)
        }

        this.pointer.update(this.delta)
    }

    postUpdate()
    {
        if(this.world.car)
        {
            if(this.mode === 'car')
            {
                this.driver.postUpdate(this.delta)
            }
            else
            {
                this.walker.postUpdate(this.delta)
            }
        }

        this.updateHeadWorld()
        this.handMenu.update()
        this.environment.update(this.head.worldPosition)
        this.performance.update(this.head.worldPosition)
        this.comfort.update(this.delta)
        this.menu.postUpdate(this.delta)
    }

    render()
    {
        this.renderer.render(this.scene, this.camera)
    }
}

/**
 * Where the VR visitor starts: on foot, a few steps from the starting
 * area, facing north so the car lands in front of them
 */
export const XRSpawn = { x: 0, y: - 7.5, yaw: Math.PI * 0.5 }
