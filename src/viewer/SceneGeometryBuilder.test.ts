import {describe, expect, it} from "vitest";
import {rearArmTickPoints, SceneGeometryBuilder} from "./SceneGeometryBuilder";

describe("SceneGeometryBuilder", () => {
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
