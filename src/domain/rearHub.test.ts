import {describe, expect, it} from "vitest";
import {createProjectFromTemplate, DEFAULT_TEMPLATE_KEY} from "../templates/templates";
import {acceptedRearPosition, rearPositionReachable} from "./dragConstraints";
import {solveSuspension} from "./kinematics";
import {rearHubSideSpec, rotationAngleRad, solveRearHubSide, solveRearHubs} from "./rearHub";
import type {Vec3} from "./types";

const project = () => createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

type SideSolution = ReturnType<typeof solveRearHubSide>;

// Every pairwise distance between the five points fixed to the hub and its trailing arm.
const rigidDistances = (side: SideSolution) => {
    const points = [side.main, side.toe, side.camber, side.trailing, side.trailingTip];
    return points.flatMap((a, index) => points.slice(index + 1).map((b) => distance(a, b)));
};

describe("rear hub solver", () => {
    it("assembles the default static geometry exactly, with the arm tip on its chassis mount", () => {
        const value = project();
        const hubs = solveRearHubs(value, {verticalMm: [0, 0]});
        for (const side of [0, 1] as const) {
            const spec = rearHubSideSpec(value, side);
            expect(distance(hubs.mainOuterMounts[side], spec.mainInner)).toBeCloseTo(spec.mainLengthMm, 7);
            expect(distance(hubs.toeOuterMounts[side], spec.toeInner)).toBeCloseTo(spec.toeLengthMm, 7);
            expect(distance(hubs.camberOuterMounts[side], spec.camberInner)).toBeCloseTo(spec.camberLengthMm, 7);
            expect(distance(hubs.trailingTips[side], spec.trailingMount)).toBeCloseTo(0, 7);
            expect(hubs.bushingOffsetsMm[side]).toBeCloseTo(0, 7);
            expect(rotationAngleRad(hubs.rotations[side])).toBeCloseTo(0, 7);
            expect(distance(hubs.trailingAttachPoints[side], hubs.trailingTips[side])).toBeCloseTo(value.rearHub.trailingArmLengthMm, 7);
        }
    });

    it("mirrors the left and right hubs", () => {
        const hubs = solveRearHubs(project(), {verticalMm: [40, 40]});
        for (const points of [hubs.mainOuterMounts, hubs.toeOuterMounts, hubs.camberOuterMounts, hubs.trailingAttachPoints, hubs.trailingTips]) {
            expect(points[0][0]).toBeCloseTo(points[1][0], 7);
            expect(points[0][1]).toBeCloseTo(-points[1][1], 7);
            expect(points[0][2]).toBeCloseTo(points[1][2], 7);
        }
        expect(hubs.bushingOffsetsMm[0]).toBeCloseTo(hubs.bushingOffsetsMm[1], 7);
    });

    it("keeps the hub and trailing arm one rigid body through travel, with every arm at its length", () => {
        const value = project();
        value.rearHub.trailingArmBushingMaxDeflectionMm = 10;
        const spec = rearHubSideSpec(value, 0);
        const expected = rigidDistances(solveRearHubSide(value, 0, 0));
        for (const vertical of [-150, -100, -50, 0, 50, 100, 150]) {
            const side = solveRearHubSide(value, 0, vertical);
            rigidDistances(side).forEach((length, index) => expect(length).toBeCloseTo(expected[index], 7));
            expect(distance(side.main, spec.mainInner)).toBeCloseTo(spec.mainLengthMm, 7);
            expect(distance(side.toe, spec.toeInner)).toBeCloseTo(spec.toeLengthMm, 7);
            expect(distance(side.camber, spec.camberInner)).toBeCloseTo(spec.camberLengthMm, 7);
            expect(side.main[2]).toBeCloseTo(spec.staticZMm + vertical, 7);
        }
    });

    it("lets the arm tip deflect only vertically, within the max deflection", () => {
        const value = project();
        value.rearHub.trailingArmBushingMaxDeflectionMm = 10;
        const spec = rearHubSideSpec(value, 0);
        for (const vertical of [-150, -80, -20, 20, 80, 150]) {
            const side = solveRearHubSide(value, 0, vertical);
            expect(side.trailingTip[0]).toBeCloseTo(spec.trailingMount[0], 7);
            expect(side.trailingTip[1]).toBeCloseTo(spec.trailingMount[1], 7);
            expect(side.trailingTip[2]).not.toBeCloseTo(spec.trailingMount[2], 3);
            expect(side.bushingOffsetMm).toBeCloseTo(Math.abs(side.trailingTip[2] - spec.trailingMount[2]), 9);
            expect(side.bushingOffsetMm).toBeLessThanOrEqual(value.rearHub.trailingArmBushingMaxDeflectionMm);
        }
    });

    it("derives the forward position from the height and pitches the hub as the wheel moves", () => {
        const value = project();
        value.rearHub.trailingArmBushingMaxDeflectionMm = 10;
        const lower = solveRearHubSide(value, 0, -150);
        const upper = solveRearHubSide(value, 0, 150);
        expect(upper.main[2] - lower.main[2]).toBeCloseTo(300, 7);
        expect(upper.longitudinalOffsetMm).toBeGreaterThan(0);
        expect(upper.longitudinalOffsetMm).toBeCloseTo(upper.main[0] - solveRearHubSide(value, 0, 0).main[0], 7);
        expect(rotationAngleRad(upper.rotation, lower.rotation)).toBeGreaterThan(0.1);
    });

    it("moves the pose smoothly along the travel path", () => {
        const value = project();
        value.rearHub.trailingArmBushingMaxDeflectionMm = 10;
        let previous = solveRearHubSide(value, 0, -150);
        for (let vertical = -145; vertical <= 150; vertical += 5) {
            const side = solveRearHubSide(value, 0, vertical);
            expect(distance(side.main, previous.main)).toBeLessThan(8);
            expect(rotationAngleRad(side.rotation, previous.rotation)).toBeLessThan(0.05);
            previous = side;
        }
    });

    it("has a finite range of motion limited by the bushing max deflection", () => {
        const value = project();
        const reachable = (vertical: number) => rearPositionReachable(value, 0, {verticalMm: vertical, longitudinalMm: 0});
        expect(reachable(0)).toBe(true);
        expect(reachable(100)).toBe(true);
        expect(reachable(-100)).toBe(true);
        expect(reachable(150)).toBe(false);
        expect(reachable(-150)).toBe(false);
        expect(reachable(250)).toBe(false);
        expect(reachable(-250)).toBe(false);
        expect(reachable(900)).toBe(false);
    });

    it("grows the range with the max deflection and locks the hub at zero", () => {
        const value = project();
        const reachable = (vertical: number) => rearPositionReachable(value, 0, {verticalMm: vertical, longitudinalMm: 0});
        value.rearHub.trailingArmBushingMaxDeflectionMm = 0;
        expect(reachable(0)).toBe(true);
        expect(reachable(5)).toBe(false);
        value.rearHub.trailingArmBushingMaxDeflectionMm = 2;
        expect(reachable(30)).toBe(true);
        expect(reachable(150)).toBe(false);
        value.rearHub.trailingArmBushingMaxDeflectionMm = 10;
        expect(reachable(150)).toBe(true);
    });

    it("stops a drag at the limit of the reachable range and reports the derived forward position", () => {
        const value = project();
        let current = {verticalMm: 0, longitudinalMm: 0};
        for (let step = 0; step < 10; step += 1) {
            value.rearSuspension.leftVerticalOffsetMm = current.verticalMm;
            current = acceptedRearPosition(value, 0, {verticalMm: 2000, longitudinalMm: 0});
            expect(rearPositionReachable(value, 0, current)).toBe(true);
        }
        expect(current.verticalMm).toBeGreaterThan(100);
        expect(current.verticalMm).toBeLessThan(150);
        expect(current.longitudinalMm).toBeCloseTo(solveRearHubSide(value, 0, current.verticalMm).longitudinalOffsetMm, 7);
    });
});


describe("rear trailing arm in the suspension snapshot", () => {
    it("floats the arm tip within the bushing travel of its chassis mount", () => {
        const value = project();
        value.rearSuspension.leftVerticalOffsetMm = 60;
        value.rearSuspension.rightVerticalOffsetMm = -40;
        const snapshot = solveSuspension(value);
        expect(snapshot.trailingArms).not.toBeNull();
        for (const side of [0, 1] as const) {
            const [toe, start, end] = snapshot.trailingArms![side];
            expect(toe).toEqual(snapshot.rearSolution!.toeOuterMounts[side]);
            expect(end).toEqual(snapshot.rearSolution!.trailingTips[side]);
            expect(distance(start, end)).toBeCloseTo(value.rearHub.trailingArmLengthMm, 7);
            expect(distance(end, snapshot.trailingArmMounts[side])).toBeLessThanOrEqual(value.rearHub.trailingArmBushingMaxDeflectionMm);
        }
        expect(snapshot.geometryMessage).toBe("");
    });

    it("reports an unreachable rear instead of a pose when the link lengths cannot be met", () => {
        const value = project();
        value.rearSuspension.mainArmLengthMm = 1;
        const snapshot = solveSuspension(value);
        expect(snapshot.trailingArms).toBeNull();
        expect(snapshot.geometryMessage).not.toBe("");
    });

    it("reports an unreachable rear when the static pose strains the bushing past its travel", () => {
        const value = project();
        value.rearHub.trailingArmLengthMm += 15;
        value.rearHub.trailingArmBushingMaxDeflectionMm = 0;
        const snapshot = solveSuspension(value);
        expect(snapshot.trailingArms).toBeNull();
        expect(snapshot.geometryMessage).not.toBe("");
    });
});
