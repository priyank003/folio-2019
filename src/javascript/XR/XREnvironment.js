import * as THREE from 'three'

/**
 * The website paints a flat, screen-space gradient behind the world, which
 * would be glued to your eyes in a headset. In VR we replace it with a real
 * ground plane that stretches to the horizon and a sky dome, using the same
 * orange palette so the world keeps its look.
 *
 * Also: texture quality for the headset (mipmaps + anisotropy instead of
 * nearest filtering) and VR versions of the keyboard instruction labels.
 */

// Raw sRGB values (the pipeline outputs colors untouched, like the website)
const rgb = (_hex) =>
{
    const color = new THREE.Color()
    color.setHex(_hex, THREE.LinearSRGBColorSpace)
    return color
}

const PALETTE = {
    groundA: rgb(0xf5aa58),
    groundB: rgb(0xf5883c),
    groundC: rgb(0xff9043),
    groundD: rgb(0xf89d4f),
    horizon: rgb(0xffb877),
    zenith: rgb(0xfde3bd)
}

const NOISE = /* glsl */`
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    float noise(vec2 p)
    {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
    }
`

export default class XREnvironment
{
    constructor(_options)
    {
        this.scene = _options.scene
        this.renderer = _options.renderer
        this.resources = _options.resources
        this.world = _options.world

        this.container = new THREE.Group()
        this.container.visible = false
        this.scene.add(this.container)

        this.cameraPosition = new THREE.Vector3()

        this.setGround()
        this.setSky()
        this.setLabels()
    }

    setGround()
    {
        this.ground = {}
        this.ground.material = new THREE.ShaderMaterial({
            uniforms: {
                uColorA: { value: PALETTE.groundA },
                uColorB: { value: PALETTE.groundB },
                uColorC: { value: PALETTE.groundC },
                uColorD: { value: PALETTE.groundD },
                uHorizon: { value: PALETTE.horizon },
                uCamera: { value: this.cameraPosition },
                uFadeStart: { value: 70 },
                uFadeEnd: { value: 420 }
            },
            vertexShader: /* glsl */`
                varying vec3 vWorld;

                void main()
                {
                    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
                    vWorld = worldPosition.xyz;
                    gl_Position = projectionMatrix * viewMatrix * worldPosition;
                }
            `,
            fragmentShader: /* glsl */`
                uniform vec3 uColorA;
                uniform vec3 uColorB;
                uniform vec3 uColorC;
                uniform vec3 uColorD;
                uniform vec3 uHorizon;
                uniform vec3 uCamera;
                uniform float uFadeStart;
                uniform float uFadeEnd;

                varying vec3 vWorld;

                ${NOISE}

                void main()
                {
                    vec2 p = vWorld.xy;

                    // Large, soft color patches from the original palette
                    float n1 = noise(p * 0.018);
                    float n2 = noise(p * 0.043 + 17.0);
                    vec3 color = mix(mix(uColorA, uColorB, n1), mix(uColorD, uColorC, n1), smoothstep(0.2, 0.8, n2) * 0.65);

                    // Fade into the horizon color so ground and sky meet seamlessly
                    float fade = smoothstep(uFadeStart, uFadeEnd, distance(p, uCamera.xy));
                    gl_FragColor = vec4(mix(color, uHorizon, fade), 1.0);
                }
            `,
            polygonOffset: true,
            polygonOffsetFactor: 2,
            polygonOffsetUnits: 2
        })

        this.ground.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800, 1, 1), this.ground.material)
        this.ground.mesh.position.z = - 0.01
        this.ground.mesh.renderOrder = 998 // after scenery: less overdraw (Meta WebXR best practice)
        this.ground.mesh.frustumCulled = false
        this.container.add(this.ground.mesh)
    }

    setSky()
    {
        this.sky = {}
        this.sky.material = new THREE.ShaderMaterial({
            uniforms: {
                uHorizon: { value: PALETTE.horizon },
                uZenith: { value: PALETTE.zenith },
                uCamera: { value: this.cameraPosition }
            },
            vertexShader: /* glsl */`
                varying vec3 vWorld;

                void main()
                {
                    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
                    vWorld = worldPosition.xyz;
                    gl_Position = projectionMatrix * viewMatrix * worldPosition;
                }
            `,
            fragmentShader: /* glsl */`
                uniform vec3 uHorizon;
                uniform vec3 uZenith;
                uniform vec3 uCamera;

                varying vec3 vWorld;

                void main()
                {
                    vec3 direction = normalize(vWorld - uCamera);
                    float height = smoothstep(0.0, 0.55, direction.z);
                    gl_FragColor = vec4(mix(uHorizon, uZenith, height), 1.0);
                }
            `,
            side: THREE.BackSide,
            depthWrite: false
        })

        this.sky.mesh = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24), this.sky.material)
        this.sky.mesh.renderOrder = 999 // drawn last among opaques
        this.sky.mesh.frustumCulled = false
        this.container.add(this.sky.mesh)
    }

    /**
     * VR versions of the keyboard instructions, drawn sharp (4x the original
     * resolution). Alpha maps read the green channel: white = visible.
     */
    setLabels()
    {
        this.labels = {}
        this.labels.swapped = false
        this.labels.originals = new Map()

        const font = (_size) => `700 ${_size}px "Roboto Condensed", "Arial Narrow", sans-serif`

        const makeCanvas = (_width, _height) =>
        {
            const canvas = document.createElement('canvas')
            canvas.width = _width
            canvas.height = _height
            const context = canvas.getContext('2d')
            context.fillStyle = '#000'
            context.fillRect(0, 0, _width, _height)
            context.fillStyle = '#fff'
            context.strokeStyle = '#fff'
            context.textBaseline = 'middle'
            return { canvas, context }
        }

        const keyBox = (_context, _label, _right, _y, _height) =>
        {
            _context.font = font(_height * 0.62)
            const width = Math.max(_height, _context.measureText(_label).width + _height * 0.5)
            const lineWidth = _height * 0.085
            _context.lineWidth = lineWidth
            _context.strokeRect(_right - width + lineWidth * 0.5, _y - _height * 0.5 + lineWidth * 0.5, width - lineWidth, _height - lineWidth)
            _context.textAlign = 'center'
            _context.fillText(_label, _right - width * 0.5, _y + _height * 0.04)
        }

        // "Use your arrow keys to move around" (512x128 -> 2048x512)
        this.labels.drawArrows = () =>
        {
            const { canvas, context } = makeCanvas(2048, 512)
            context.font = font(150)
            context.textAlign = 'left'
            context.fillText('GRAB THESE', 10, 95)
            context.fillText('KEYS', 1480, 95)
            context.fillText('HOP IN WITH  Y', 310, 330)
            return canvas
        }

        // Other instructions (512x512 -> 2048x2048)
        this.labels.drawOther = () =>
        {
            const { canvas, context } = makeCanvas(2048, 2048)
            const rows = [
                ['L-STICK', 'STEER / WALK'],
                ['R TRIGGER', 'GAS / SELECT'],
                ['L TRIGGER', 'BRAKE / REVERSE'],
                ['GRIP', 'BOOST / GRAB'],
                ['Y', 'GET IN / OUT'],
                ['B', 'HONK / MENU']
            ]
            const rowHeight = 2048 / rows.length

            rows.forEach(([_key, _action], _index) =>
            {
                const y = rowHeight * (_index + 0.5)
                keyBox(context, _key, 640, y, 200)
                context.font = font(170)
                context.textAlign = 'left'
                context.fillText(_action, 720, y + 8)
            })

            return canvas
        }

        // Area key icon (Enter key -> controller A button)
        this.labels.drawKey = () =>
        {
            const { canvas, context } = makeCanvas(512, 512)
            context.lineWidth = 34
            context.beginPath()
            context.arc(256, 256, 200, 0, Math.PI * 2)
            context.stroke()
            context.font = font(300)
            context.textAlign = 'center'
            context.fillText('A', 256, 272)
            return canvas
        }
    }

    swapLabels(_toVR)
    {
        const targets = [
            ['introInstructionsArrowsTexture', this.labels.drawArrows],
            ['introInstructionsOtherTexture', this.labels.drawOther],
            ['areaKeyEnterTexture', this.labels.drawKey]
        ]

        for(const [_name, _draw] of targets)
        {
            const texture = this.resources.items[_name]

            if(!texture)
            {
                continue
            }

            if(_toVR)
            {
                if(!this.labels.originals.has(_name))
                {
                    this.labels.originals.set(_name, texture.image)
                }

                texture.image = _draw()
            }
            else if(this.labels.originals.has(_name))
            {
                texture.image = this.labels.originals.get(_name)
            }

            texture.needsUpdate = true
        }

        this.labels.swapped = _toVR
    }

    /**
     * Sharp textures in the headset: trilinear + anisotropic filtering,
     * no nearest-neighbour magnification (the source of "pixelated" labels).
     */
    improveTextures()
    {
        const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy()
        const seen = new Set()

        const improve = (_texture) =>
        {
            if(!_texture || !_texture.isTexture || seen.has(_texture) || _texture.isDataTexture || _texture.isRenderTargetTexture)
            {
                return
            }

            seen.add(_texture)
            _texture.anisotropy = maxAnisotropy
            _texture.magFilter = THREE.LinearFilter
            _texture.minFilter = THREE.LinearMipmapLinearFilter
            _texture.generateMipmaps = true
            _texture.needsUpdate = true
        }

        this.scene.traverse((_object) =>
        {
            const materials = Array.isArray(_object.material) ? _object.material : [_object.material]

            for(const _material of materials)
            {
                if(!_material)
                {
                    continue
                }

                improve(_material.map)
                improve(_material.alphaMap)
                improve(_material.matcap)

                if(_material.uniforms)
                {
                    for(const _key in _material.uniforms)
                    {
                        improve(_material.uniforms[_key].value)
                    }
                }
            }
        })

        // Textures that may not be on a mesh yet (labels created later)
        for(const _key in this.resources.items)
        {
            improve(this.resources.items[_key])
        }
    }

    setActive(_active)
    {
        this.container.visible = _active

        // The website's screen-space background
        if(this.world.floor)
        {
            this.world.floor.container.visible = !_active
        }

        this.swapLabels(_active)

        if(_active)
        {
            this.improveTextures()
        }
    }

    update(_cameraWorldPosition)
    {
        this.cameraPosition.copy(_cameraWorldPosition)
        this.sky.mesh.position.copy(_cameraWorldPosition)
        this.ground.mesh.position.x = _cameraWorldPosition.x
        this.ground.mesh.position.y = _cameraWorldPosition.y
    }
}
