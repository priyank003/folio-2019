import * as THREE from 'three'

/**
 * Desktop testing without a headset: Meta's Immersive Web Emulation Runtime
 * (IWER) emulates a Quest 3 and its Touch controllers. Open the site with
 * `?emulate` and use the DevUI overlay, or script it from the console with
 * `xrTest` (e.g. `await xrTest.tap('left', 'y-button')`).
 */
export default async function installEmulator()
{
    const { XRDevice, metaQuest3 } = await import('iwer')
    const xrDevice = new XRDevice(metaQuest3)

    // Desktop Chrome ships its own navigator.xr (no headset): replace it
    xrDevice.installRuntime({ forceInstall: true })

    try
    {
        const { DevUI } = await import('@iwer/devui')
        new DevUI(xrDevice)
    }
    catch(_error)
    {
        console.warn('[VR] IWER DevUI unavailable', _error)
    }

    window.xrDevice = xrDevice
    window.xrTest = createTestHelpers(xrDevice)
    return xrDevice
}

/**
 * Small scripting helpers for automated checks in the emulator.
 * Button ids: trigger, squeeze, thumbstick, a-button, b-button (right),
 * x-button, y-button (left).
 */
function createTestHelpers(_device)
{
    const app = () => window.application.xr

    return {
        device: _device,
        wait: (_ms) => new Promise((_resolve) => setTimeout(_resolve, _ms)),

        press(_hand, _id, _value = 1)
        {
            _device.controllers[_hand].updateButtonValue(_id, _value)
        },

        stick(_hand, _x, _y)
        {
            _device.controllers[_hand].updateAxes('thumbstick', _x, _y)
        },

        async tap(_hand, _id, _duration = 150)
        {
            this.press(_hand, _id, 1)
            await this.wait(_duration)
            this.press(_hand, _id, 0)
            await this.wait(150)
        },

        async hold(_hand, _id, _value, _duration)
        {
            this.press(_hand, _id, _value)
            await this.wait(_duration)
            this.press(_hand, _id, 0)
        },

        // Point a controller at a world-space point (world units)
        aimAt(_hand, _worldPoint)
        {
            const xr = app()
            const local = _worldPoint.clone()
            xr.rig.updateMatrixWorld(true)
            xr.rig.worldToLocal(local)

            const controller = _device.controllers[_hand]
            const eye = new THREE.Vector3(controller.position.x, controller.position.y, controller.position.z)
            const matrix = new THREE.Matrix4().lookAt(eye, local, new THREE.Vector3(0, 1, 0))
            const quaternion = new THREE.Quaternion().setFromRotationMatrix(matrix)
            controller.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w)
        },

        // World position of a button on an XRPanel
        panelButton(_panel, _id)
        {
            const button = _panel.buttons.find((_button) => _button.id === _id)
            const u = (button.x + button.width * 0.5) / _panel.canvas.width
            const v = (button.y + button.height * 0.5) / _panel.canvas.height
            _panel.mesh.updateMatrixWorld(true)
            return _panel.mesh.localToWorld(new THREE.Vector3((u - 0.5) * _panel.width, (0.5 - v) * _panel.height, 0))
        },

        /**
         * Hand tracking: switch input, set poses ('default', 'pinch', 'fist',
         * 'point', 'open'...), pinch amount (>= 0.9 selects), placement
         */
        handMode(_on = true)
        {
            _device.primaryInputMode = _on ? 'hand' : 'controller'
        },

        handPose(_hand, _poseId)
        {
            _device.hands[_hand].poseId = _poseId
        },

        pinch(_hand, _value)
        {
            _device.hands[_hand].updatePinchValue(_value)
        },

        handAt(_hand, _position, _quaternion = null)
        {
            const hand = _device.hands[_hand]
            hand.position.set(_position[0], _position[1], _position[2])
            if(_quaternion)
            {
                hand.quaternion.set(_quaternion[0], _quaternion[1], _quaternion[2], _quaternion[3])
            }
        },

        // Point a hand (its -Z) at a world-space point
        aimHandAt(_hand, _worldPoint)
        {
            const xr = app()
            const local = _worldPoint.clone()
            xr.rig.updateMatrixWorld(true)
            xr.rig.worldToLocal(local)

            const hand = _device.hands[_hand]
            const eye = new THREE.Vector3(hand.position.x, hand.position.y, hand.position.z)
            const matrix = new THREE.Matrix4().lookAt(eye, local, new THREE.Vector3(0, 1, 0))
            const quaternion = new THREE.Quaternion().setFromRotationMatrix(matrix)
            hand.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w)
        },

        resetControllers()
        {
            for(const _hand of ['left', 'right'])
            {
                const controller = _device.controllers[_hand]
                controller.position.set(_hand === 'left' ? - 0.25 : 0.25, 1.5, - 0.4)
                controller.quaternion.set(0, 0, 0, 1)
            }
        },

        async enter()
        {
            const button = document.querySelector('.js-vr-button')
            while(button.hidden || button.disabled)
            {
                await this.wait(200)
            }
            button.click()
            while(!app().isPresenting)
            {
                await this.wait(100)
            }
        }
    }
}
