import * as THREE from 'three'
import CANNON from 'cannon'

import XRConfig from './XRConfig.js'
import { deadzone } from './XRInput.js'

const PLAYER_GROUP = 2

/**
 * On foot, first person.
 *
 * The player is a sphere body inside the same cannon world as the car and
 * the props, so walking pushes bricks, bowling pins and the letters, and
 * walls block you. Real room-scale steps move the body too; when the body is
 * blocked the view is pushed back (no walking through walls).
 *
 * Left stick: walk (head relative), click to sprint
 * Right stick: left / right snap (or smooth) turn, push forward to aim a
 *              teleport, release to jump there
 */
export default class XRWalker
{
    constructor(_options)
    {
        this.app = _options.app
        this.physics = null
        this.enabled = false
        this.sprint = false
        this.turnLatched = false

        this.body = null
        this.radius = XRConfig.playerRadius
        this.position = new THREE.Vector3() // feet, world units

        this.setTeleport()
    }

    ensureBody()
    {
        if(this.body)
        {
            return
        }

        this.physics = this.app.world.physics

        this.body = new CANNON.Body({
            mass: XRConfig.playerMass,
            shape: new CANNON.Sphere(this.radius),
            fixedRotation: true,
            material: this.physics.materials.items.dummy,
            linearDamping: 0
        })
        this.body.allowSleep = false
        this.body.collisionFilterGroup = PLAYER_GROUP
        this.body.updateMassProperties()
    }

    enable(_x, _y, _yaw)
    {
        this.ensureBody()

        this.body.position.set(_x, _y, this.radius)
        this.body.velocity.setZero()

        if(!this.enabled)
        {
            this.physics.world.addBody(this.body)
        }

        this.enabled = true
        this.sprint = false

        this.app.placeHead(_x, _y, _yaw)
        this.applyHeight()

        this.app.world.subject.override = this.position
        this.position.set(_x, _y, 0)
    }

    disable()
    {
        if(this.enabled && this.body)
        {
            this.physics.world.removeBody(this.body)
        }

        this.enabled = false
        this.hideTeleport()
        this.app.comfort.target = 0
    }

    get heightBoost()
    {
        return this.app.settings.height === 'seated' ? XRConfig.seatedHeightBoost : 0
    }

    applyHeight()
    {
        this.app.rig.position.z = this.body.position.z - this.radius + this.heightBoost / this.app.scale
        this.app.rig.updateMatrixWorld(true)
    }

    preUpdate(_delta)
    {
        if(!this.enabled)
        {
            return
        }

        const app = this.app
        const input = app.input
        const left = input.left
        const right = input.right

        // Buttons
        if(left.down('b'))
        {
            // Y: hop in when close, otherwise call the car over
            if(this.distanceToCar() < XRConfig.carEnterDistance)
            {
                app.enterCar()
                return
            }

            app.summonCar()
        }

        if(right.down('a'))
        {
            app.interactWithCurrentArea()
        }

        if(right.down('b'))
        {
            app.menu.toggleMain()
        }

        // Walk
        const stickX = deadzone(left.stick.x)
        const stickY = deadzone(left.stick.y)
        const magnitude = Math.min(1, Math.hypot(stickX, stickY))

        if(left.down('thumbstick'))
        {
            this.sprint = !this.sprint
        }

        if(magnitude === 0)
        {
            this.sprint = false
        }

        const yaw = app.headWorldYaw()
        const forwardX = Math.cos(yaw)
        const forwardY = Math.sin(yaw)
        const rightX = Math.sin(yaw)
        const rightY = - Math.cos(yaw)

        const speed = (this.sprint ? XRConfig.sprintSpeed : XRConfig.walkSpeed) / app.scale
        let velocityX = 0
        let velocityY = 0

        if(magnitude > 0)
        {
            const moveX = forwardX * - stickY + rightX * stickX
            const moveY = forwardY * - stickY + rightY * stickX
            const length = Math.hypot(moveX, moveY) || 1
            velocityX = moveX / length * speed * magnitude
            velocityY = moveY / length * speed * magnitude
        }

        // Follow real steps in the room
        const head = app.head.worldPosition
        const followX = head.x - this.body.position.x
        const followY = head.y - this.body.position.y
        const followDistance = Math.hypot(followX, followY)

        if(followDistance > 1.5)
        {
            // Tracking jump (recenter, lost tracking): snap instead of sliding
            this.body.position.x = head.x
            this.body.position.y = head.y
        }
        else
        {
            const maxFollowSpeed = 6
            const followScale = Math.min(1, maxFollowSpeed * _delta / Math.max(followDistance, 0.0001))
            velocityX += followX * followScale / _delta
            velocityY += followY * followScale / _delta
        }

        this.body.velocity.x = velocityX
        this.body.velocity.y = velocityY
        this.body.wakeUp()

        // Hands: hold a left pinch (not on a menu, nothing to grab) to aim
        // the teleport, release to jump there
        const leftHand = app.hands.left
        const teleport = this.teleport

        if(leftHand.tracked && !teleport.aiming)
        {
            if(leftHand.down('pinch') && !app.pointer.isTargetingUI('left', false) && !app.grab.wouldGrab('left'))
            {
                teleport.pendingSince = performance.now()
                teleport.hand = 'left'
            }

            if(!leftHand.pinch)
            {
                teleport.pendingSince = 0
            }
            else if(teleport.pendingSince && performance.now() - teleport.pendingSince > 250)
            {
                teleport.pendingSince = 0
                teleport.aiming = true
                teleport.byHand = true
            }
        }

        // Turn / teleport with the right stick
        const turnX = right.stick.x
        const turnY = right.stick.y
        let turning = false

        if(teleport.aiming && teleport.byHand)
        {
            this.updateTeleportAim()

            if(!leftHand.pinch || !leftHand.tracked)
            {
                teleport.byHand = false
                this.executeTeleport()
            }
        }
        else if(this.teleport.aiming)
        {
            this.updateTeleportAim()

            if(Math.abs(turnY) < 0.35 && Math.abs(turnX) < 0.6)
            {
                this.executeTeleport()
            }
        }
        else if(turnY < - 0.75 && Math.abs(turnX) < 0.5)
        {
            this.teleport.hand = 'right'
            this.teleport.aiming = true
            this.updateTeleportAim()
        }
        else if(app.settings.turning === 'smooth')
        {
            const amount = deadzone(turnX, 0.2)
            if(amount !== 0)
            {
                app.turn(- amount * THREE.MathUtils.degToRad(XRConfig.smoothTurnSpeed) * _delta)
                turning = true
            }
        }
        else
        {
            if(!this.turnLatched && Math.abs(turnX) > 0.7)
            {
                this.turnLatched = true
                app.turn(- Math.sign(turnX) * THREE.MathUtils.degToRad(XRConfig.snapTurnDegrees))
                right.pulse(0.15, 15)
            }
            else if(this.turnLatched && Math.abs(turnX) < 0.3)
            {
                this.turnLatched = false
            }
        }

        // Comfort vignette while moving artificially
        const moving = magnitude * (this.sprint ? 1 : 0.7)
        app.comfort.target = Math.min(1, moving + (turning ? 0.6 : 0)) * app.comfortLevel
    }

    postUpdate()
    {
        if(!this.enabled)
        {
            return
        }

        const app = this.app

        // Put the head back over the body (push back when blocked)
        app.updateHeadWorld()
        const head = app.head.worldPosition
        app.rig.position.x += this.body.position.x - head.x
        app.rig.position.y += this.body.position.y - head.y

        // Keep the player on the ground (stable camera elevation)
        if(this.body.position.z < this.radius)
        {
            this.body.position.z = this.radius
            this.body.velocity.z = Math.max(0, this.body.velocity.z)
        }

        this.applyHeight()

        this.position.set(this.body.position.x, this.body.position.y, 0)
        this.updateTeleportVisuals()
    }

    distanceToCar()
    {
        const car = this.app.world.car

        if(!car || !this.body)
        {
            return Infinity
        }

        return Math.hypot(car.position.x - this.body.position.x, car.position.y - this.body.position.y)
    }

    /**
     * Teleport: a dotted arc from the right controller to the floor
     */
    setTeleport()
    {
        this.teleport = {}
        this.teleport.aiming = false
        this.teleport.hand = 'right'
        this.teleport.byHand = false
        this.teleport.pendingSince = 0
        this.teleport.valid = false
        this.teleport.target = new THREE.Vector3()
        this.teleport.points = []
        this.teleport.dotCount = 28

        this.teleport.group = new THREE.Group()
        this.teleport.group.visible = false

        this.teleport.dotMaterial = new THREE.MeshBasicMaterial({ color: 0xfff3e6, transparent: true, opacity: 0.9, depthWrite: false })
        this.teleport.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.035, 8, 6), this.teleport.dotMaterial, this.teleport.dotCount)
        this.teleport.dots.frustumCulled = false
        this.teleport.group.add(this.teleport.dots)

        this.teleport.ringMaterial = new THREE.MeshBasicMaterial({ color: 0xfff3e6, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide })
        this.teleport.ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 40), this.teleport.ringMaterial)
        this.teleport.group.add(this.teleport.ring)

        this.teleport.dummy = new THREE.Object3D()
        this.teleport.raycastResult = new CANNON.RaycastResult()
    }

    updateTeleportAim()
    {
        const controller = this.app.controllers[this.teleport.hand]

        if(!controller)
        {
            this.teleport.valid = false
            return
        }

        if(!this.teleport.group.parent)
        {
            this.app.scene.add(this.teleport.group)
        }

        const origin = new THREE.Vector3()
        const direction = new THREE.Vector3(0, 0, - 1)
        controller.ray.getWorldPosition(origin)
        direction.applyQuaternion(controller.ray.getWorldQuaternion(new THREE.Quaternion())).normalize()

        const speed = XRConfig.teleportSpeed
        const gravity = 9.8
        const points = [origin.clone()]
        const world = this.physics.world
        const result = this.teleport.raycastResult
        let hit = null
        let valid = false

        for(let i = 1; i <= 40 && !hit; i++)
        {
            const t = i * 0.05
            const point = new THREE.Vector3(
                origin.x + direction.x * speed * t,
                origin.y + direction.y * speed * t,
                origin.z + direction.z * speed * t - 0.5 * gravity * t * t
            )

            const previous = points[points.length - 1]
            result.reset()
            world.raycastClosest(
                new CANNON.Vec3(previous.x, previous.y, previous.z),
                new CANNON.Vec3(point.x, point.y, point.z),
                { collisionFilterMask: 1, skipBackfaces: true },
                result
            )

            if(result.hasHit)
            {
                hit = new THREE.Vector3(result.hitPointWorld.x, result.hitPointWorld.y, result.hitPointWorld.z)
                const normalUp = result.hitNormalWorld.z > 0.8
                valid = result.body === this.physics.floor.body && normalUp
                points.push(hit)
            }
            else
            {
                points.push(point)
            }
        }

        if(hit && valid)
        {
            const distance = Math.hypot(hit.x - this.body.position.x, hit.y - this.body.position.y)
            valid = distance < XRConfig.teleportMaxDistance && distance > 0.5
        }

        this.teleport.points = points
        this.teleport.valid = !!hit && valid
        if(hit)
        {
            this.teleport.target.copy(hit)
        }
    }

    updateTeleportVisuals()
    {
        const teleport = this.teleport

        if(!teleport.aiming || teleport.points.length < 2)
        {
            teleport.group.visible = false
            return
        }

        teleport.group.visible = true
        const color = teleport.valid ? 0xfff3e6 : 0xff5a3c
        teleport.dotMaterial.color.setHex(color)
        teleport.ringMaterial.color.setHex(color)

        // Sample the polyline evenly with dots (scaled to world units)
        const points = teleport.points
        const lengths = [0]
        for(let i = 1; i < points.length; i++)
        {
            lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]))
        }
        const total = lengths[lengths.length - 1]
        const scale = 1 / this.app.scale
        let segment = 1

        for(let i = 0; i < teleport.dotCount; i++)
        {
            const distance = (i + 0.5) / teleport.dotCount * total
            while(segment < points.length - 1 && lengths[segment] < distance)
            {
                segment++
            }
            const segmentLength = lengths[segment] - lengths[segment - 1] || 1
            const alpha = (distance - lengths[segment - 1]) / segmentLength
            teleport.dummy.position.lerpVectors(points[segment - 1], points[segment], alpha)
            teleport.dummy.scale.setScalar(scale)
            teleport.dummy.updateMatrix()
            teleport.dots.setMatrixAt(i, teleport.dummy.matrix)
        }
        teleport.dots.instanceMatrix.needsUpdate = true

        teleport.ring.visible = teleport.valid
        teleport.ring.position.copy(teleport.target)
        teleport.ring.position.z += 0.02
        teleport.ring.scale.setScalar(scale * (1 + Math.sin(performance.now() * 0.008) * 0.06))
    }

    executeTeleport()
    {
        const teleport = this.teleport
        teleport.aiming = false

        if(!teleport.valid)
        {
            teleport.group.visible = false
            return
        }

        const target = teleport.target.clone()
        this.app.input.right.pulse(0.3, 30)

        this.app.comfort.blink(() =>
        {
            this.body.position.set(target.x, target.y, this.radius)
            this.body.velocity.setZero()
            this.app.placeHead(target.x, target.y)
            this.applyHeight()
        }, 90)

        teleport.group.visible = false
    }

    hideTeleport()
    {
        this.teleport.byHand = false
        this.teleport.pendingSince = 0
        this.teleport.aiming = false
        this.teleport.group.visible = false
    }
}
