/**
 * VR tuning. Distances are in meters unless noted "units" (world units).
 * The original world is Z-up and roughly 1 unit = 1 m with a go-kart sized
 * car. We scale it by `worldScale` so the car feels like a real car.
 */
const params = new URLSearchParams(window.location.search)
const number = (_name, _default) =>
{
    const value = parseFloat(params.get(_name))
    return Number.isFinite(value) ? value : _default
}

const XRConfig = {
    // World
    worldScale: number('scale', 1.5), // 1 world unit = 1.5 m

    // Rendering (Quest 3): sharper than the default eye buffer, MSAA on,
    // light fixed foveation, 90 Hz
    framebufferScale: number('fb', 1.3),
    foveation: number('fov', 0.3),
    targetFrameRate: number('hz', 90),
    near: 0.05,
    far: 1500,

    // On foot (Meta comfort guidance: near real-world speeds)
    walkSpeed: 2.0,
    sprintSpeed: 4.2,
    playerRadius: 0.28, // units
    playerMass: 20,
    snapTurnDegrees: 30,
    smoothTurnSpeed: 100, // degrees per second
    seatedHeightBoost: 0.45, // meters added when "Seated" is selected

    // Teleport
    teleportSpeed: 9, // units / s launch speed of the arc
    teleportMaxDistance: 18, // units

    // Car
    seat: { x: - 0.02, y: 0.15, z: 1.06 }, // driver eye, chassis local units (x forward, y left, z up); left-hand drive
    carEnterDistance: 3.2, // units
    carHeightSmoothing: 12, // filters suspension bounce out of the view
    handsOffBrakeRatio: 0.6, // hand tracking: letting go of the wheel brakes at up to this share of the full brake...
    handsOffBrakeDecel: 20, // ...following a steady slowdown, km/h per second (50 km/h -> 0 in 2.5 s)
    reverseMaxKmh: 20, // backing up faster than this is disorienting

    // Grab
    grabRadius: 0.16, // units around the hand
    forceGrabDistance: 12, // units, laser "pull" grab range
    throwMultiplier: 1.35,

    // Comfort vignette strength presets
    vignetteLevels: { off: 0, low: 0.55, high: 1 }
}

export default XRConfig
