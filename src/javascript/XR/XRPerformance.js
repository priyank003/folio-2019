import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import shadowFragment from '../../shaders/shadow/fragment.glsl'

/**
 * Draw-call budget for Quest Browser (no multiview: every draw happens
 * twice, once per eye).
 *
 * - Static scenery (hundreds of small matcap meshes) is merged into one mesh
 *   per material per 30-unit cell, so frustum culling still works
 * - Repeated props (bricks...) become InstancedMesh batches
 * - All blob shadows are drawn in a single instanced draw; fully transparent
 *   or far ones are skipped (Meta WebXR best practice: avoid rendering empty
 *   transparency)
 *
 * Everything is reverted when leaving VR, so the website is untouched.
 */
const CELL_SIZE = 30
const SHADOW_DISTANCE = 60

export default class XRPerformance
{
    constructor(_options)
    {
        this.app = _options.app
        this.merged = null
        this.hiddenMeshes = []
        this.instances = null
        this.instancedSources = []
    }

    /**
     * Repeated dynamic props (124 identical bricks...) become InstancedMesh
     * batches whose matrices follow the physics every frame
     */
    instanceDynamic()
    {
        const world = this.app.world

        if(this.instances || !world.objects)
        {
            return
        }

        const groups = new Map()

        for(const _object of world.objects.items)
        {
            if(_object.collision.body.mass === 0)
            {
                continue
            }

            _object.container.traverse((_child) =>
            {
                const material = _child.material
                if(!_child.isMesh || !_child.visible || !material || !material.uniforms || !material.uniforms.matcap)
                {
                    return
                }

                const key = `${_child.geometry.uuid}_${material.uuid}`
                if(!groups.has(key))
                {
                    groups.set(key, { geometry: _child.geometry, material, meshes: [] })
                }
                groups.get(key).meshes.push(_child)
            })
        }

        this.instances = []

        for(const [, _group] of groups)
        {
            if(_group.meshes.length < 2)
            {
                continue
            }

            const mesh = new THREE.InstancedMesh(_group.geometry, _group.material, _group.meshes.length)
            mesh.frustumCulled = false
            mesh.matrixAutoUpdate = false
            mesh.visible = false
            world.container.add(mesh)

            this.instances.push({ mesh, sources: _group.meshes })
            this.instancedSources.push(..._group.meshes)
        }
    }

    updateInstances()
    {
        if(!this.instances)
        {
            return
        }

        for(const _instance of this.instances)
        {
            const sources = _instance.sources

            for(let i = 0; i < sources.length; i++)
            {
                const source = sources[i]
                source.updateWorldMatrix(true, false)
                _instance.mesh.setMatrixAt(i, source.matrixWorld)
            }

            _instance.mesh.instanceMatrix.needsUpdate = true
        }
    }

    mergeStatic()
    {
        const world = this.app.world

        if(this.merged || !world.objects)
        {
            return
        }

        const groups = new Map()
        const box = new THREE.Box3()
        const center = new THREE.Vector3()

        for(const _object of world.objects.items)
        {
            if(_object.collision.body.mass !== 0)
            {
                continue
            }

            _object.container.updateMatrixWorld(true)

            _object.container.traverse((_child) =>
            {
                const material = _child.material
                if(!_child.isMesh || !_child.visible || !material || !material.uniforms || !material.uniforms.matcap)
                {
                    return
                }

                box.setFromObject(_child).getCenter(center)
                const key = `${material.uuid}_${Math.floor(center.x / CELL_SIZE)}_${Math.floor(center.y / CELL_SIZE)}`

                let geometry = _child.geometry.clone()
                for(const _name of Object.keys(geometry.attributes))
                {
                    if(_name !== 'position' && _name !== 'normal')
                    {
                        geometry.deleteAttribute(_name)
                    }
                }
                if(!geometry.attributes.normal)
                {
                    geometry.computeVertexNormals()
                }
                if(geometry.index)
                {
                    geometry = geometry.toNonIndexed()
                }
                geometry.morphAttributes = {}
                geometry.applyMatrix4(_child.matrixWorld)

                if(!groups.has(key))
                {
                    groups.set(key, { material, geometries: [] })
                }
                groups.get(key).geometries.push(geometry)
                this.hiddenMeshes.push(_child)
            })
        }

        this.merged = new THREE.Group()
        this.merged.name = 'xrMergedStatic'

        for(const [, _group] of groups)
        {
            const geometry = mergeGeometries(_group.geometries, false)
            if(!geometry)
            {
                continue
            }

            geometry.computeBoundingSphere()
            const mesh = new THREE.Mesh(geometry, _group.material)
            mesh.matrixAutoUpdate = false
            this.merged.add(mesh)
        }

        world.container.add(this.merged)
        this.merged.visible = false
    }

    setActive(_active)
    {
        if(_active)
        {
            this.mergeStatic()
            this.instanceDynamic()
        }

        if(this.instances)
        {
            for(const _instance of this.instances)
            {
                _instance.mesh.visible = _active
            }

            for(const _mesh of this.instancedSources)
            {
                _mesh.visible = !_active
            }
        }

        // Invisible hover planes over each area: keep them raycastable but
        // stop drawing them (fully transparent draws still cost)
        const areas = this.app.world.areas
        if(areas)
        {
            for(const _area of areas.items)
            {
                _area.mouseMesh.visible = !_active
            }
        }

        if(this.merged)
        {
            this.merged.visible = _active

            for(const _mesh of this.hiddenMeshes)
            {
                _mesh.visible = !_active
            }
        }

        const shadows = this.app.world.shadows
        if(shadows)
        {
            if(_active)
            {
                this.instanceShadows()
            }

            shadows.container.visible = !_active

            if(this.shadowInstances)
            {
                this.shadowInstances.mesh.visible = _active
            }
        }
    }

    /**
     * One instanced draw for every blob shadow (alpha per instance)
     */
    instanceShadows()
    {
        const shadows = this.app.world.shadows

        if(this.shadowInstances || !shadows)
        {
            return
        }

        const max = shadows.items.length + 64
        const geometry = shadows.geometry.clone()
        const alpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1)
        alpha.setUsage(THREE.DynamicDrawUsage)
        geometry.setAttribute('aAlpha', alpha)

        const material = new THREE.ShaderMaterial({
            uniforms: {
                uColor: { value: shadows.materials.base.uniforms.uColor.value },
                uAlpha: { value: 1 },
                uFadeRadius: { value: shadows.materials.base.uniforms.uFadeRadius.value }
            },
            vertexShader: /* glsl */`
                attribute float aAlpha;
                varying vec2 vUv;
                varying float vAlpha;

                void main()
                {
                    vUv = uv;
                    vAlpha = aAlpha;
                    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: shadowFragment
                .replace('varying vec2 vUv;', 'varying vec2 vUv;\nvarying float vAlpha;')
                .replace('strength *= uAlpha;', 'strength *= uAlpha * vAlpha;'),
            transparent: true,
            depthWrite: false
        })

        const mesh = new THREE.InstancedMesh(geometry, material, max)
        mesh.frustumCulled = false
        mesh.matrixAutoUpdate = false
        mesh.count = 0
        mesh.visible = false
        this.app.world.container.add(mesh)

        this.shadowInstances = { mesh, alpha, max }
    }

    updateShadowInstances(_headWorldPosition)
    {
        const shadows = this.app.world.shadows
        const instances = this.shadowInstances

        if(!shadows || !instances)
        {
            return
        }

        const maxDistanceSquared = SHADOW_DISTANCE * SHADOW_DISTANCE
        let count = 0

        for(const _shadow of shadows.items)
        {
            const alpha = _shadow.material.uniforms.uAlpha.value
            if(alpha <= 0.01 || count >= instances.max)
            {
                continue
            }

            const dx = _shadow.mesh.position.x - _headWorldPosition.x
            const dy = _shadow.mesh.position.y - _headWorldPosition.y
            if(dx * dx + dy * dy > maxDistanceSquared)
            {
                continue
            }

            _shadow.mesh.updateWorldMatrix(true, false)
            instances.mesh.setMatrixAt(count, _shadow.mesh.matrixWorld)
            instances.alpha.array[count] = alpha
            count++
        }

        instances.mesh.count = count
        instances.mesh.instanceMatrix.needsUpdate = true
        instances.alpha.needsUpdate = true
    }

    update(_headWorldPosition)
    {
        this.updateInstances()

        this.updateShadowInstances(_headWorldPosition)
    }
}
