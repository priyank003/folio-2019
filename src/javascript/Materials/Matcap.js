import * as THREE from 'three'

import shaderFragment from '../../shaders/matcap/fragment.glsl'
import shaderVertex from '../../shaders/matcap/vertex.glsl'

/**
 * Shared across every matcap material.
 * Matcaps are view dependent: in a headset the shading would swim every time
 * the head turns or tilts. In VR the XR layer sets uMatcapFixed to 1 and the
 * shading is computed from a fixed virtual camera (the original isometric
 * angle), so the world keeps the exact look of the website and stays stable.
 */
export const matcapSharedUniforms = {
    uMatcapFixed: { value: 0 },
    uMatcapViewMatrix: { value: new THREE.Matrix3() }
}

export default function()
{
    const uniforms = {
        ...THREE.UniformsLib.common,
        ...THREE.UniformsLib.bumpmap,
        ...THREE.UniformsLib.normalmap,
        ...THREE.UniformsLib.displacementmap,
        ...THREE.UniformsLib.fog,
        matcap: { value: null },
        uRevealProgress: { value: null },
        uIndirectDistanceAmplitude: { value: null },
        uIndirectDistanceStrength: { value: null },
        uIndirectDistancePower: { value: null },
        uIndirectAngleStrength: { value: null },
        uIndirectAngleOffset: { value: null },
        uIndirectAnglePower: { value: null },
        uIndirectColor: { value: null },
        uMatcapFixed: matcapSharedUniforms.uMatcapFixed,
        uMatcapViewMatrix: matcapSharedUniforms.uMatcapViewMatrix
    }

    const extensions = {
        derivatives: false,
        fragDepth: false,
        drawBuffers: false,
        shaderTextureLOD: false
    }

    const defines = {
        MATCAP: ''
    }

    const material = new THREE.ShaderMaterial({
        wireframe: false,
        transparent: false,
        uniforms,
        extensions,
        defines,
        lights: false,
        vertexShader: shaderVertex,
        fragmentShader: shaderFragment
    })

    return material
}
