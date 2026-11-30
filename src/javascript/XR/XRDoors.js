import * as THREE from 'three'

const REACH = 0.09 // meters: a grab this close to a handle opens the door
const HOVER = 0.16 // meters: the handle lights up when a hand is this close
const HIGHLIGHT = new THREE.MeshBasicMaterial({ color: '#ffb36b' })

/**
 * Door handles on the driver's door (left-hand drive), like a real car:
 * grab the outside handle to get in, the inside one to get out.
 * Works with tracked hands (fist or pinch) and controllers (grip).
 * A handle lights up when a hand comes close enough to use it.
 */
export default class XRDoors
{
    constructor(_options)
    {
        this.app = _options.app
        this.cooldownUntil = 0
        this.usedAt = 0
        this.temp = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), handle: new THREE.Vector3() }
        this.outside = null // built once the car has loaded (see update)
    }

    /**
     * Pull handle on the outside of the driver's door, just under the top
     * edge of the body (about 1 m above the ground at world scale)
     */
    buildOutside()
    {
        const chassis = this.app.world.car.chassis.object
        const { metal, black } = this.app.world.materials.shades.items

        this.outside = new THREE.Group()
        this.outside.name = 'xrDoorHandleOutside'
        this.outside.position.set(0.02, 0.462, 0.655)
        chassis.add(this.outside)

        const recess = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.006, 0.042), black)
        this.outside.add(recess)

        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.016, 0.02), metal)
        bar.position.y = 0.017
        this.outside.add(bar)

        for(const _x of [- 0.034, 0.034])
        {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.014), metal)
            post.position.set(_x, 0.008, 0)
            this.outside.add(post)
        }

        this.outsideBar = bar
    }

    /**
     * A grab started on a handle this frame (or just before): the grab
     * system must not pick up an object with the same gesture
     */
    get justUsed()
    {
        if(!this.outside)
        {
            return false
        }
        return performance.now() - this.usedAt < 400
    }

    grabDown(_handedness)
    {
        const hands = this.app.hands
        if(hands.isTracked(_handedness))
        {
            return hands.hand(_handedness).grabDown
        }
        return this.app.input.hand(_handedness).down('squeeze')
    }

    update()
    {
        const app = this.app
        const driver = app.driver

        if(!this.outside)
        {
            if(!app.world || !app.world.car || !app.world.car.chassis || !app.world.materials)
            {
                return
            }
            this.buildOutside()
        }
        const inCabin = app.mode === 'car' && driver.view === 'cockpit' && driver.cockpit
        const onFoot = app.mode === 'foot'

        // The outside handle belongs to the body: hidden from inside the cabin
        this.outside.visible = app.mode !== 'car' || driver.view !== 'cockpit'

        const target = onFoot ? this.outsideBar : (inCabin ? driver.cockpit.doorHandle : null)
        let hovering = false

        if(target && performance.now() > this.cooldownUntil)
        {
            const { handle } = this.temp
            target.getWorldPosition(handle)

            for(const _key of ['left', 'right'])
            {
                const distance = this.distanceToHand(_key, handle)
                if(distance === null)
                {
                    continue
                }
                if(distance < HOVER)
                {
                    hovering = true
                }

                if(distance < REACH && this.grabDown(_key))
                {
                    app.input.hand(_key).pulse(0.6, 40)
                    this.cooldownUntil = performance.now() + 1500
                    this.usedAt = performance.now()

                    if(onFoot)
                    {
                        app.enterCar()
                    }
                    else
                    {
                        app.exitCar()
                    }
                    break
                }
            }
        }

        this.setHighlight(this.outsideBar, hovering && target === this.outsideBar)
        if(driver.cockpit)
        {
            this.setHighlight(driver.cockpit.doorHandle, hovering && target === driver.cockpit.doorHandle)
        }
    }

    /**
     * Meters from a point to the closest part of a hand that can hold a
     * handle (palm, pinch, index tip), or to the controller grip
     */
    distanceToHand(_handedness, _point)
    {
        const app = this.app
        if(app.hands.isTracked(_handedness))
        {
            const state = app.hands.hand(_handedness)
            return Math.min(
                state.palmCenter.distanceTo(_point),
                state.pinchPoint.distanceTo(_point),
                state.indexTip.distanceTo(_point)
            ) * app.scale
        }

        const { position, quaternion } = this.temp
        if(!app.grab.getGripPose(_handedness, position, quaternion))
        {
            return null
        }
        return position.distanceTo(_point) * app.scale
    }

    setHighlight(_mesh, _active)
    {
        if(!_mesh.userData.baseMaterial)
        {
            _mesh.userData.baseMaterial = _mesh.material
        }
        const material = _active ? HIGHLIGHT : _mesh.userData.baseMaterial
        if(_mesh.material !== material)
        {
            _mesh.material = material
        }
    }
}
