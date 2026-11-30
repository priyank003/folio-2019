/**
 * Reads Quest Touch controllers (xr-standard mapping) every frame and keeps
 * edge states so modes can ask "was A just pressed?".
 *
 * xr-standard: buttons 0 trigger, 1 squeeze, 3 thumbstick, 4 A/X, 5 B/Y
 *              axes 2/3 thumbstick x/y
 */
const BUTTONS = { trigger: 0, squeeze: 1, thumbstick: 3, a: 4, b: 5 }

class Hand
{
    constructor(_handedness)
    {
        this.handedness = _handedness
        this.source = null
        this.gamepad = null
        this.connected = false
        this.pressed = {}
        this.previous = {}
        this.values = {}
        this.stick = { x: 0, y: 0 }

        for(const _name in BUTTONS)
        {
            this.pressed[_name] = false
            this.previous[_name] = false
            this.values[_name] = 0
        }
    }

    update(_source)
    {
        this.source = _source
        this.gamepad = _source ? _source.gamepad : null
        this.connected = !!this.gamepad

        for(const _name in BUTTONS)
        {
            this.previous[_name] = this.pressed[_name]

            const button = this.gamepad ? this.gamepad.buttons[BUTTONS[_name]] : null
            this.values[_name] = button ? button.value : 0
            this.pressed[_name] = button ? button.pressed : false
        }

        const axes = this.gamepad ? this.gamepad.axes : null
        if(axes && axes.length >= 4)
        {
            this.stick.x = axes[2]
            this.stick.y = axes[3]
        }
        else
        {
            this.stick.x = 0
            this.stick.y = 0
        }
    }

    down(_name)
    {
        return this.pressed[_name] && !this.previous[_name]
    }

    up(_name)
    {
        return !this.pressed[_name] && this.previous[_name]
    }

    value(_name)
    {
        return this.values[_name]
    }

    pulse(_intensity = 0.4, _duration = 40)
    {
        const actuator = this.gamepad && this.gamepad.hapticActuators && this.gamepad.hapticActuators[0]

        if(actuator && actuator.pulse)
        {
            actuator.pulse(_intensity, _duration).catch(() => {})
        }
        else if(this.gamepad && this.gamepad.vibrationActuator && this.gamepad.vibrationActuator.playEffect)
        {
            this.gamepad.vibrationActuator.playEffect('dual-rumble', { duration: _duration, strongMagnitude: _intensity, weakMagnitude: _intensity }).catch(() => {})
        }
    }
}

export default class XRInput
{
    constructor()
    {
        this.left = new Hand('left')
        this.right = new Hand('right')
    }

    update(_session)
    {
        let left = null
        let right = null

        if(_session)
        {
            for(const _source of _session.inputSources)
            {
                // Tracked hands expose a pinch "gamepad": hands have their
                // own gestures (XRHands), so ignore it here
                if(!_source.gamepad || _source.hand)
                {
                    continue
                }

                if(_source.handedness === 'left')
                {
                    left = _source
                }
                else if(_source.handedness === 'right')
                {
                    right = _source
                }
            }
        }

        this.left.update(left)
        this.right.update(right)
    }

    hand(_handedness)
    {
        return _handedness === 'left' ? this.left : this.right
    }
}

/**
 * Remove the thumbstick dead zone and keep a smooth response curve
 */
export function deadzone(_value, _zone = 0.15)
{
    const magnitude = Math.abs(_value)

    if(magnitude < _zone)
    {
        return 0
    }

    return Math.sign(_value) * (magnitude - _zone) / (1 - _zone)
}
