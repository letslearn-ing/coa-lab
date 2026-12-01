// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
export const FILAMENT_GLOW = '#ffa95a';
export const makeMaterials = () => {
    const m = {
        brass: new THREE.MeshPhysicalMaterial({ color: '#d8b56f', metalness: 1, roughness: 0.3 }),
        copper: new THREE.MeshPhysicalMaterial({ color: '#e39a72', metalness: 1, roughness: 0.32 }),
        nickel: new THREE.MeshPhysicalMaterial({ color: '#cfd0d2', metalness: 1, roughness: 0.24 }),
        steel: new THREE.MeshPhysicalMaterial({ color: '#b9bbbe', metalness: 1, roughness: 0.35 }),
        solder: new THREE.MeshPhysicalMaterial({ color: '#d9d9d9', metalness: 1, roughness: 0.16 }),
        porcelain: new THREE.MeshPhysicalMaterial({
            color: '#dcd8d0',
            roughness: 0.42,
            clearcoat: 0.6,
            clearcoatRoughness: 0.18,
        }),
        bakelite: new THREE.MeshPhysicalMaterial({
            color: '#2b2a2c',
            roughness: 0.35,
            clearcoat: 0.8,
            clearcoatRoughness: 0.12,
        }),
        blackGlass: new THREE.MeshPhysicalMaterial({ color: '#0e0e10', roughness: 0.12, clearcoat: 1 }),
        stemGlass: new THREE.MeshPhysicalMaterial({
            color: '#ffffff',
            roughness: 0.18,
            transmission: 1,
            thickness: 0.15,
            ior: 1.5,
        }),
        insulation: new THREE.MeshPhysicalMaterial({
            color: '#e9e9e7',
            roughness: 0.48,
            clearcoat: 0.25,
            clearcoatRoughness: 0.4,
        }),
    };
    for (const x of [m.brass, m.copper, m.nickel, m.steel, m.solder]) {
        x.userData.envIntensity = 1.0;
    }
    m.stemGlass.userData.envIntensity = 1.2;
    m.blackGlass.userData.envIntensity = 0.8;
    m.porcelain.userData.envIntensity = 0.38;
    m.bakelite.userData.envIntensity = 0.6;
    return {
        ...m,
        dispose: () => Object.values(m).forEach((x) => x.dispose()),
    };
};
export type Materials = ReturnType<typeof makeMaterials>;
export const makeBulbMaterials = () => ({
    glass: new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        roughness: 0.02,
        transmission: 1,
        thickness: 0.03,
        ior: 1.5,
        specularIntensity: 1,
        emissive: FILAMENT_GLOW,
        emissiveIntensity: 0,
        userData: { envIntensity: 1.8 },
    }),
    filament: new THREE.MeshStandardMaterial({
        color: '#4a4440',
        metalness: 0.8,
        roughness: 0.45,
        emissive: FILAMENT_GLOW,
        emissiveIntensity: 0,
    }),
});
