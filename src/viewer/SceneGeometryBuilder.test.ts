import {describe, expect, it} from "vitest";
import {rearArmTickPoints, SceneGeometryBuilder} from "./SceneGeometryBuilder";

describe("SceneGeometryBuilder", () => {
    it("applies unlimited axial angles after following the arm direction", () => {
        const start: [number, number, number] = [0, 0, 0];
        const staticEnd: [number, number, number] = [0, 1, 0];
        const end: [number, number, number] = [1, 0, 0];
        const [base, tip] = rearArmTickPoints(start, end, start, staticEnd, 450);
        expect(base.toArray()).toEqual([0.5, 0, 0]);
        const direction = tip.sub(base);
        expect(direction.x).toBeCloseTo(0);
        expect(direction.y).toBeCloseTo(-70);
        expect(direction.z).toBeCloseTo(0);
        const huge = rearArmTickPoints(start, end, start, staticEnd, Number.MAX_VALUE);
        expect(huge[1].toArray().every(Number.isFinite)).toBe(true);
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
