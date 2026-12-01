// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { hexNut, knurledCap } from '../three/geom';
import { Materials } from '../three/materials';
export const POST = {
    nutAF: 0.78,
    nutH: 0.22,
    washerR: 0.46,
    washerH: 0.05,
    shaftR: 0.16,
    gap: 0.28,
    capR: 0.42,
    capH: 0.6,
} as const;
export const POST_ATTACH_Y = POST.nutH + POST.washerH + POST.gap / 2;
export const POST_HEIGHT = POST.nutH + POST.washerH + POST.gap + POST.capH + 0.05;
export const createBindingPost = (mats: Materials, capMaterial?: THREE.Material): THREE.Group => {
    const g = new THREE.Group();
    g.name = '接线柱';
    const nut = new THREE.Mesh(hexNut(POST.nutAF, POST.nutH), mats.nickel);
    const washer = new THREE.Mesh(new THREE.CylinderGeometry(POST.washerR, POST.washerR, POST.washerH, 64), mats.nickel);
    washer.position.y = POST.nutH + POST.washerH / 2;
    const shaftH = POST.gap + POST.capH * 0.5;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(POST.shaftR, POST.shaftR, shaftH, 32), mats.nickel);
    shaft.position.y = POST.nutH + POST.washerH + shaftH / 2;
    const cap = new THREE.Mesh(knurledCap(POST.capR, POST.capH, 30, 0.03), capMaterial ?? mats.nickel);
    cap.position.y = POST.nutH + POST.washerH + POST.gap;
    for (const m of [nut, washer, shaft, cap]) {
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
    }
    return g;
};
