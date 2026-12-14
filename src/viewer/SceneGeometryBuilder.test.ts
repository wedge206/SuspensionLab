import * as THREE from "three";
import {describe, expect, it, vi} from "vitest";
import {rearArmTickPoints, SceneGeometryBuilder} from "./SceneGeometryBuilder";

describe("SceneGeometryBuilder", () => {
    it("adds a soft glow only to draggable points and disposes its resources", () => {
        vi.stubGlobal("document", {createElement: () => ({className: "", hidden: false, setAttribute: vi.fn()})});
        try {
            const builder = new SceneGeometryBuilder(vi.fn(), vi.fn());
            const draggable = [...builder.ballJoints, ...builder.steeringRackPivots, ...builder.rearMainArmOuterMounts];
            const other = [...builder.pickups, ...builder.rearMainArmInnerMounts, ...builder.steeringPivots];
            const glows = draggable.map((point) => {
                expect(point.children).toHaveLength(1);
                const glow = point.children[0];
                expect(glow).toBeInstanceOf(THREE.Sprite);
                return glow as THREE.Sprite;
            });
            expect(other.every((point) => point.children.length === 0)).toBe(true);
            expect(glows.every((glow, index) => glow.material.color.equals(draggable[index].material.color))).toBe(true);
            const texture = glows[0].material.map!;
            expect(glows.every((glow) => glow.material.map === texture && !glow.material.depthWrite)).toBe(true);
            const data = texture.image.data as Uint8Array;
            expect(data[3]).toBe(0);
            expect(data[(32 * 64 + 32) * 4 + 3]).toBeGreaterThan(240);
            expect(data[(32 * 64 + 44) * 4 + 3]).toBe(255);
            expect(data[(32 * 64 + 58) * 4 + 3]).toBeLessThan(10);

            builder.setRearArmVisibility(false);
            expect(builder.rearMainArmOuterMounts.every((point) => !point.visible)).toBe(true);
            builder.setRearArmVisibility(true);
            expect(builder.rearMainArmOuterMounts.every((point) => point.visible)).toBe(true);

            const textureDispose = vi.spyOn(texture, "dispose");
            const materialDisposes = glows.map((glow) => vi.spyOn(glow.material, "dispose"));
            vi.spyOn(builder, "disposeGroundGeometry").mockImplementation(() => {});
            builder.dispose();
            expect(textureDispose).toHaveBeenCalledOnce();
            expect(materialDisposes.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("twists the tick about the arm axis by the hub's rotation component along it", () => {
        const start: [number, number, number] = [0, 0, 0];
        const end: [number, number, number] = [1, 0, 0];
        const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
        const [base, restTip] = rearArmTickPoints(start, end, start, end, identity, identity);
        expect(base.toArray()).toEqual([0.5, 0, 0]);
        expect(restTip.sub(base).toArray()).toEqual([0, 0, 70]);
        const quarter = [1, 0, 0, 0, 0, -1, 0, 1, 0] as const;
        const [b2, twisted] = rearArmTickPoints(start, end, start, end, quarter, identity);
        const direction = twisted.sub(b2);
        expect(direction.x).toBeCloseTo(0);
        expect(direction.y).toBeCloseTo(-70);
        expect(direction.z).toBeCloseTo(0);
        const yaw = [0, -1, 0, 1, 0, 0, 0, 0, 1] as const;
        const [b3, swung] = rearArmTickPoints(start, end, start, end, yaw, identity);
        expect(swung.sub(b3).z).toBeCloseTo(70);
    });
    it("creates the chassis frame points at the requested stations", () => {
        const builder = Object.create(SceneGeometryBuilder.prototype) as SceneGeometryBuilder;
        const points = builder.framePoints(120, 310, [-700, -640]);

        expect(points).toHaveLength(18);
        expect(points[0].toArray()).toEqual([-900, -430, 310]);
        expect(points[1].toArray()).toEqual([850, -430, 310]);
        expect(points[14].toArray()).toEqual([-700, -430, 310]);
        expect(points[16].toArray()).toEqual([-640, -430, 310]);
    });
});
