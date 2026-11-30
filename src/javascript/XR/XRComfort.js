import * as THREE from 'three'

/**
 * Comfort vignette (tunnel vision during artificial motion) and a fade used
 * as a "blink" for teleports and getting in / out of the car.
 *
 * Drawn as a clip-space quad: in WebXR three renders it once per eye, so the
 * clear hole stays centered on each eye's own optical axis.
 */
export default class XRComfort
{
    constructor(_options)
    {
        this.scene = _options.scene

        this.strength = 0 // current, eased
        this.target = 0
        this.fade = 0
        this.fadeTween = null

        this.material = new THREE.ShaderMaterial({
            uniforms: {
                uStrength: { value: 0 },
                uFade: { value: 0 }
            },
            vertexShader: /* glsl */`
                varying vec2 vNdc;
                varying vec2 vCenter;

                void main()
                {
                    // Optical center of this eye (asymmetric projection on Quest)
                    vCenter = vec2(- projectionMatrix[2][0], - projectionMatrix[2][1]);
                    vNdc = position.xy;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                uniform float uStrength;
                uniform float uFade;

                varying vec2 vNdc;
                varying vec2 vCenter;

                void main()
                {
                    float radius = length(vNdc - vCenter);
                    float inner = mix(1.25, 0.32, uStrength);
                    float outer = inner + mix(0.35, 0.55, uStrength);
                    float vignette = smoothstep(inner, outer, radius) * step(0.001, uStrength);
                    float alpha = max(vignette, uFade);
                    gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
                }
            `,
            transparent: true,
            depthTest: false,
            depthWrite: false
        })

        this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
        this.mesh.frustumCulled = false
        this.mesh.renderOrder = 10000
        this.mesh.visible = false
        this.scene.add(this.mesh)
    }

    setActive(_active)
    {
        this.active = _active
        this.mesh.visible = false
    }

    /**
     * Fade to black, run the callback, fade back. Used to hide discontinuous
     * camera changes (Meta comfort guidance: "blinks").
     */
    blink(_callback, _duration = 110)
    {
        const start = performance.now()
        this.fadeTween = { start, duration: _duration, callback: _callback, called: false }
    }

    update(_delta)
    {
        // Ease vignette strength (seconds based)
        const easing = 1 - Math.exp(- _delta * (this.target > this.strength ? 10 : 4))
        this.strength += (this.target - this.strength) * easing

        // Blink
        if(this.fadeTween)
        {
            const tween = this.fadeTween
            const progress = (performance.now() - tween.start) / tween.duration

            if(progress < 1)
            {
                this.fade = progress
            }
            else if(!tween.called)
            {
                tween.called = true
                this.fade = 1
                tween.callback()
                tween.start = performance.now()
            }

            if(tween.called)
            {
                const back = (performance.now() - tween.start) / tween.duration
                this.fade = 1 - Math.min(back, 1)

                if(back >= 1)
                {
                    this.fadeTween = null
                    this.fade = 0
                }
            }
        }

        this.material.uniforms.uStrength.value = this.strength
        this.material.uniforms.uFade.value = this.fade

        // A fully transparent full-screen pass still costs GPU time: skip it
        this.mesh.visible = !!this.active && (this.strength > 0.005 || this.fade > 0)
    }
}
