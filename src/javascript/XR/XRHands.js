import * as THREE from 'three'

/**
 * Hand tracking (no controllers): gestures from the WebXR hand joints.
 *
 * pinch  thumb tip touching index tip (select, teleport, small grabs)
 * fist   middle, ring and pinky curled (grab, hold the steering wheel)
 * palmUp palm facing the eyes (wrist menu)
 *
 * Distances are measured in meters (world units x worldScale). Every gesture
 * has hysteresis so it does not flicker on the edge.
 */
const JOINTS = [
    'wrist', 'thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip',
    'index-finger-metacarpal', 'middle-finger-metacarpal', 'pinky-finger-metacarpal', 'index-finger-phalanx-proximal'
]

class HandState
{
    constructor(_handedness)
    {
        this.handedness = _handedness
        this.tracked = false
        this.object = null // three.js XRHand group (renderer.xr.getHand)
        this.joints = {}
        for(const _name of JOINTS)
        {
            this.joints[_name] = new THREE.Vector3()
        }

        this.pinch = false
        this.fist = false
        this.palmUp = false
        this.previous = { pinch: false, fist: false }
        this.pinchDistance = 1

        this.palmCenter = new THREE.Vector3() // world
        this.pinchPoint = new THREE.Vector3() // world
        this.indexTip = new THREE.Vector3() // world
        this.palmNormal = new THREE.Vector3()
        this.quaternion = new THREE.Quaternion() // wrist orientation, world
    }

    down(_gesture)
    {
        return this[_gesture] && !this.previous[_gesture]
    }

    up(_gesture)
    {
        return !this[_gesture] && this.previous[_gesture]
    }

    /** Pinch or fist: anything that reads as "holding" */
    get grabbing()
    {
        return this.pinch || this.fist
    }

    get grabDown()
    {
        return (this.pinch || this.fist) && !(this.previous.pinch || this.previous.fist)
    }

    get grabUp()
    {
        return !(this.pinch || this.fist) && (this.previous.pinch || this.previous.fist)
    }
}

export default class XRHands
{
    constructor(_options)
    {
        this.app = _options.app
        this.left = new HandState('left')
        this.right = new HandState('right')
        this.temp = new THREE.Vector3()
        this.tempQuaternion = new THREE.Quaternion()
    }

    hand(_handedness)
    {
        return _handedness === 'left' ? this.left : this.right
    }

    /**
     * Is this hand currently driven by hand tracking (not a controller)?
     */
    isTracked(_handedness)
    {
        return this.hand(_handedness).tracked
    }

    get anyTracked()
    {
        return this.left.tracked || this.right.tracked
    }

    update(_session)
    {
        const scale = this.app.scale
        const handed = { left: null, right: null }

        if(_session)
        {
            for(const _source of _session.inputSources)
            {
                if(_source.hand && (_source.handedness === 'left' || _source.handedness === 'right'))
                {
                    handed[_source.handedness] = _source
                }
            }
        }

        for(const _state of [this.left, this.right])
        {
            _state.previous.pinch = _state.pinch
            _state.previous.fist = _state.fist

            const source = handed[_state.handedness]
            const object = this.app.handObjects[_state.handedness]
            const wrist = object && object.joints ? object.joints.wrist : null

            _state.tracked = !!(source && object && wrist && wrist.visible !== false)
            _state.object = object

            if(!_state.tracked)
            {
                _state.pinch = false
                _state.fist = false
                _state.palmUp = false
                continue
            }

            // Joint world positions (world units)
            object.updateMatrixWorld(true)
            for(const _name of JOINTS)
            {
                const joint = object.joints[_name]
                if(joint)
                {
                    joint.getWorldPosition(_state.joints[_name])
                }
            }

            const j = _state.joints
            const meters = (_a, _b) => _a.distanceTo(_b) * scale

            // Pinch (with hysteresis)
            _state.pinchDistance = meters(j['thumb-tip'], j['index-finger-tip'])
            _state.pinch = _state.pinch ? _state.pinchDistance < 0.035 : _state.pinchDistance < 0.018

            // Fist: starts with all four fingers curled (a pointing index is
            // not a fist, so poking a menu never grabs the wheel or a nearby
            // object). It lasts until the middle, ring and pinky open: on a
            // wheel or an object the index relaxes outward without letting go.
            // Measured on Quest 3 (tip to wrist): tight fist 6-9 cm with the
            // index at 8-11 cm, relaxed grip index 13-15 cm, open hand 15-18 cm,
            // pointing index 17+ cm
            const curl = (meters(j['middle-finger-tip'], j['wrist']) + meters(j['ring-finger-tip'], j['wrist']) + meters(j['pinky-finger-tip'], j['wrist'])) / 3
            const indexCurl = meters(j['index-finger-tip'], j['wrist'])
            _state.fist = _state.fist ? curl < 0.13 : (curl < 0.105 && indexCurl < 0.125)

            // Palm center, pinch point, index tip
            _state.palmCenter.copy(j['wrist']).lerp(j['middle-finger-metacarpal'], 0.5).lerp(j['index-finger-phalanx-proximal'], 0.35)
            _state.pinchPoint.copy(j['thumb-tip']).lerp(j['index-finger-tip'], 0.5)
            _state.indexTip.copy(j['index-finger-tip'])

            // Palm normal (toward the palm side)
            const toIndex = this.temp.copy(j['index-finger-metacarpal']).sub(j['wrist'])
            const toPinky = new THREE.Vector3().copy(j['pinky-finger-metacarpal']).sub(j['wrist'])
            _state.palmNormal.crossVectors(toIndex, toPinky).normalize()
            if(_state.handedness === 'left')
            {
                _state.palmNormal.negate()
            }

            // Palm facing the eyes
            const toHead = new THREE.Vector3().copy(this.app.head.worldPosition).sub(_state.palmCenter).normalize()
            const facing = _state.palmNormal.dot(toHead)
            _state.palmUp = _state.palmUp ? facing > 0.35 : facing > 0.6

            // Wrist orientation (for held objects)
            object.joints.wrist.getWorldQuaternion(_state.quaternion)
        }
    }
}
