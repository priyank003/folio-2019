import * as THREE from 'three'

import XRConfig from './XRConfig.js'

const PLAYER_GROUP = 2

/**
 * Grab and throw any physics prop (bricks, cones, bowling balls and pins,
 * the giant letters...) with the grip button.
 *
 * - Near grab: squeeze when your hand touches an object
 * - Reach grab: point at an object and squeeze, it flies into your hand
 *
 * Held objects stay physical: they are driven by velocity toward the hand so
 * they still knock things over, then keep the hand's velocity on release.
 */
export default class XRGrab
{
    constructor(_options)
    {
        this.app = _options.app

        this.raycaster = new THREE.Raycaster()
        this.hands = {}

        for(const _handedness of ['left', 'right'])
        {
            this.hands[_handedness] = {
                handedness: _handedness,
                held: null,
                pulling: false,
                offset: new THREE.Vector3(),
                rotation: new THREE.Quaternion(),
                history: [],
                hover: null
            }
        }

        this.temp = {
            position: new THREE.Vector3(),
            quaternion: new THREE.Quaternion(),
            target: new THREE.Vector3(),
            targetQuaternion: new THREE.Quaternion(),
            bodyQuaternion: new THREE.Quaternion(),
            delta: new THREE.Quaternion()
        }
    }

    /**
     * Dynamic props from the world
     */
    getCandidates()
    {
        const objects = this.app.world.objects
        if(!objects)
        {
            return []
        }

        return objects.items.filter((_object) => _object.collision.body.mass > 0)
    }

    getGripPose(_handedness, _position, _quaternion)
    {
        // Hand tracking: palm for a fist, between thumb and index for a pinch
        const hands = this.app.hands
        if(hands.isTracked(_handedness))
        {
            const state = hands.hand(_handedness)
            _position.copy(state.fist ? state.palmCenter : state.pinchPoint)
            _quaternion.copy(state.quaternion)
            return true
        }

        const controller = this.app.controllers[_handedness]
        if(!controller)
        {
            return false
        }

        controller.grip.getWorldPosition(_position)
        controller.grip.getWorldQuaternion(_quaternion)
        return true
    }

    findNear(_position)
    {
        let best = null
        let bestDistance = XRConfig.grabRadius

        for(const _object of this.getCandidates())
        {
            const body = _object.collision.body
            if(body.aabbNeedsUpdate)
            {
                body.computeAABB()
            }

            const lower = body.aabb.lowerBound
            const upper = body.aabb.upperBound
            const dx = Math.max(lower.x - _position.x, 0, _position.x - upper.x)
            const dy = Math.max(lower.y - _position.y, 0, _position.y - upper.y)
            const dz = Math.max(lower.z - _position.z, 0, _position.z - upper.z)
            const distance = Math.hypot(dx, dy, dz)

            if(distance <= bestDistance)
            {
                bestDistance = distance
                best = _object
            }
        }

        return best
    }

    findPointed(_handedness)
    {
        const controller = this.app.controllers[_handedness]
        if(!controller)
        {
            return null
        }

        const origin = new THREE.Vector3()
        const direction = new THREE.Vector3(0, 0, - 1)
        controller.ray.getWorldPosition(origin)
        direction.applyQuaternion(controller.ray.getWorldQuaternion(new THREE.Quaternion())).normalize()

        this.raycaster.set(origin, direction)
        this.raycaster.far = XRConfig.forceGrabDistance

        const candidates = this.getCandidates()
        const containers = candidates.map((_object) => _object.container)
        const intersects = this.raycaster.intersectObjects(containers, true)

        if(!intersects.length)
        {
            return null
        }

        // Walk up to the object's container
        let node = intersects[0].object
        while(node && !containers.includes(node))
        {
            node = node.parent
        }

        return node ? candidates[containers.indexOf(node)] : null
    }

    /**
     * Grab gesture: controller grip, or a fist / pinch with tracked hands.
     * A pinch aimed at UI is a click, and the left pinch may be a teleport.
     */
    grabSignal(_handedness)
    {
        const hands = this.app.hands

        if(hands.isTracked(_handedness))
        {
            const state = hands.hand(_handedness)
            const teleport = this.app.walker.teleport
            const teleporting = (teleport.aiming || teleport.pendingSince) && teleport.hand === _handedness
            const pinchIsClick = this.app.pointer.isTargetingUI(_handedness, _handedness === 'right')
            const down = state.down('fist') || (state.down('pinch') && !pinchIsClick && !teleporting)
            return { down, held: state.grabbing }
        }

        const input = this.app.input.hand(_handedness)
        return { down: input.down('squeeze'), held: input.pressed.squeeze }
    }

    /**
     * Would grabbing now pick something up? (decides pinch = grab vs teleport)
     */
    wouldGrab(_handedness)
    {
        const position = new THREE.Vector3()
        if(!this.getGripPose(_handedness, position, new THREE.Quaternion()))
        {
            return false
        }

        return !!(this.findNear(position) || this.findPointed(_handedness))
    }

    grab(_hand, _object, _pull)
    {
        const body = _object.collision.body
        const { position, quaternion } = this.temp
        this.getGripPose(_hand.handedness, position, quaternion)

        // Already held by the other hand: take it over
        for(const _key in this.hands)
        {
            if(this.hands[_key].held === _object)
            {
                this.release(this.hands[_key], false)
            }
        }

        const inverse = quaternion.clone().invert()
        const bodyPosition = new THREE.Vector3(body.position.x, body.position.y, body.position.z)
        const bodyQuaternion = new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w)

        _hand.held = _object
        _hand.pulling = _pull
        _hand.offset.copy(_pull ? new THREE.Vector3() : bodyPosition.sub(position).applyQuaternion(inverse))
        _hand.rotation.copy(inverse.multiply(bodyQuaternion))
        _hand.history.length = 0

        // Do not collide with the player while held
        _hand.savedMask = body.collisionFilterMask
        body.collisionFilterMask = body.collisionFilterMask & ~PLAYER_GROUP
        body.wakeUp()

        this.app.input.hand(_hand.handedness).pulse(_pull ? 0.35 : 0.6, 40)
    }

    release(_hand, _throw = true)
    {
        const object = _hand.held
        if(!object)
        {
            return
        }

        const body = object.collision.body
        body.collisionFilterMask = typeof _hand.savedMask === 'number' ? _hand.savedMask : - 1

        if(_throw && !_hand.pulling)
        {
            const velocity = this.handVelocity(_hand)
            body.velocity.set(velocity.x, velocity.y, velocity.z)
        }

        _hand.held = null
        _hand.pulling = false
        this.app.input.hand(_hand.handedness).pulse(0.15, 20)
    }

    releaseAll()
    {
        for(const _key in this.hands)
        {
            this.release(this.hands[_key], false)
        }
    }

    handVelocity(_hand)
    {
        const history = _hand.history
        const velocity = new THREE.Vector3()

        if(history.length < 2)
        {
            return velocity
        }

        const first = history[0]
        const last = history[history.length - 1]
        const duration = (last.time - first.time) / 1000

        if(duration <= 0)
        {
            return velocity
        }

        velocity.copy(last.position).sub(first.position).multiplyScalar(XRConfig.throwMultiplier / duration)
        return velocity
    }

    preUpdate(_delta)
    {
        const now = performance.now()
        const { position, quaternion, target, targetQuaternion, bodyQuaternion, delta } = this.temp

        for(const _key in this.hands)
        {
            const hand = this.hands[_key]
            const signal = this.grabSignal(_key)

            if(!this.getGripPose(_key, position, quaternion))
            {
                this.release(hand, false)
                continue
            }

            // Hand velocity history (~80 ms)
            hand.history.push({ position: position.clone(), time: now })
            while(hand.history.length > 2 && now - hand.history[0].time > 80)
            {
                hand.history.shift()
            }

            // Grab (not when the same gesture just opened a car door)
            if(signal.down && !hand.held && !(this.app.doors && this.app.doors.justUsed))
            {
                const near = this.findNear(position)
                const pointed = near ? null : this.findPointed(_key)

                if(near)
                {
                    this.grab(hand, near, false)
                }
                else if(pointed)
                {
                    this.grab(hand, pointed, true)
                }
            }

            // Release
            if(!signal.held && hand.held)
            {
                this.release(hand, true)
            }

            // Drive the held body toward the hand
            if(hand.held)
            {
                const body = hand.held.collision.body
                target.copy(hand.offset).applyQuaternion(quaternion).add(position)
                targetQuaternion.copy(quaternion).multiply(hand.rotation)

                const dx = target.x - body.position.x
                const dy = target.y - body.position.y
                const dz = target.z - body.position.z
                const distance = Math.hypot(dx, dy, dz)

                if(hand.pulling)
                {
                    // Fly into the hand, then hold
                    const speed = Math.min(distance * 14, 28)
                    const scale = distance > 0.0001 ? speed / distance : 0
                    body.velocity.set(dx * scale, dy * scale, dz * scale)

                    if(distance < 0.12)
                    {
                        hand.pulling = false
                        hand.offset.set(0, 0, 0)
                    }
                }
                else
                {
                    const maxSpeed = 30
                    const scale = Math.min(1 / Math.max(_delta, 1 / 120), distance > 0 ? maxSpeed / distance : 0)
                    body.velocity.set(dx * scale, dy * scale, dz * scale)
                }

                // Angular velocity toward the hand orientation
                bodyQuaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w)
                delta.copy(targetQuaternion).multiply(bodyQuaternion.invert())
                if(delta.w < 0)
                {
                    delta.x *= - 1
                    delta.y *= - 1
                    delta.z *= - 1
                    delta.w *= - 1
                }

                const angle = 2 * Math.acos(Math.min(1, delta.w))
                const sin = Math.sqrt(1 - delta.w * delta.w)
                if(sin > 0.0001)
                {
                    const angularSpeed = Math.min(angle / Math.max(_delta, 1 / 120) * 0.8, 25)
                    body.angularVelocity.set(delta.x / sin * angularSpeed, delta.y / sin * angularSpeed, delta.z / sin * angularSpeed)
                }
                else
                {
                    body.angularVelocity.set(0, 0, 0)
                }

                body.wakeUp()
            }
        }
    }

    isHolding(_handedness)
    {
        return !!this.hands[_handedness].held
    }
}
