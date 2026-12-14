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
        const hubs = solveRearHubs(value, {verticalMm: [0, 0], longitudinalMm: [0, 0]});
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
        const hubs = solveRearHubs(project(), {verticalMm: [40, 40], longitudinalMm: [5, 5]});
        for (const points of [hubs.mainOuterMounts, hubs.toeOuterMounts, hubs.camberOuterMounts, hubs.trailingAttachPoints, hubs.trailingTips]) {
            expect(points[0][0]).toBeCloseTo(points[1][0], 7);
            expect(points[0][1]).toBeCloseTo(-points[1][1], 7);
            expect(points[0][2]).toBeCloseTo(points[1][2], 7);
        }
        expect(hubs.bushingOffsetsMm[0]).toBeCloseTo(hubs.bushingOffsetsMm[1], 7);
    });

    it("keeps the hub and trailing arm one rigid body through travel, with every arm at its length", () => {
        const value = project();
        const spec = rearHubSideSpec(value, 0);
        const staticSide = solveRearHubSide(value, 0, 0, 0);
        const expected = rigidDistances(staticSide);
        // Along the arc the hub follows about the trailing arm mount: longitudinal offset ≈ vertical² / 1300.
        for (const vertical of [-200, -150, -100, -50, 0, 50, 100, 150, 200]) {
            const side = solveRearHubSide(value, 0, vertical, Math.round(vertical ** 2 / 1300));
            rigidDistances(side).forEach((length, index) => expect(length).toBeCloseTo(expected[index], 7));
            expect(distance(side.main, spec.mainInner)).toBeCloseTo(spec.mainLengthMm, 7);
            expect(distance(side.toe, spec.toeInner)).toBeCloseTo(spec.toeLengthMm, 7);
            expect(distance(side.camber, spec.camberInner)).toBeCloseTo(spec.camberLengthMm, 7);
            expect(side.main[2]).toBeCloseTo(spec.staticZMm + vertical, 7);
            expect(side.bushingOffsetMm).toBeCloseTo(distance(side.trailingTip, spec.trailingMount), 7);
            expect(side.bushingOffsetMm).toBeLessThanOrEqual(value.rearHub.trailingArmBushingComplianceMm);
        }
    });

    it("pitches the hub about the trailing arm mount as the wheel moves up and down", () => {
        const value = project();
        const lower = solveRearHubSide(value, 0, -150, 17);
        const upper = solveRearHubSide(value, 0, 150, 17);
        expect(upper.main[2] - lower.main[2]).toBeCloseTo(300, 7);
        expect(rotationAngleRad(upper.rotation, lower.rotation)).toBeGreaterThan(0.4);
    });

    it("moves the pose smoothly along the travel path", () => {
        const value = project();
        let previous = solveRearHubSide(value, 0, -200, 31);
        for (let vertical = -195; vertical <= 200; vertical += 5) {
            const side = solveRearHubSide(value, 0, vertical, Math.round(vertical ** 2 / 1300));
            expect(distance(side.main, previous.main)).toBeLessThan(8);
            expect(rotationAngleRad(side.rotation, previous.rotation)).toBeLessThan(0.05);
            expect(Math.abs(side.bushingOffsetMm - previous.bushingOffsetMm)).toBeLessThan(2);
            previous = side;
        }
    });

    it("has a finite range of motion limited by the combined arms and the bushing travel", () => {
        const value = project();
        expect(rearPositionReachable(value, 0, {verticalMm: 0, longitudinalMm: 0})).toBe(true);
        expect(rearPositionReachable(value, 0, {verticalMm: 100, longitudinalMm: 0})).toBe(true);
        expect(rearPositionReachable(value, 0, {verticalMm: -100, longitudinalMm: 0})).toBe(true);
        expect(rearPositionReachable(value, 0, {verticalMm: 200, longitudinalMm: 34})).toBe(true);
        expect(rearPositionReachable(value, 0, {verticalMm: -200, longitudinalMm: 34})).toBe(true);
        expect(rearPositionReachable(value, 0, {verticalMm: 0, longitudinalMm: 40})).toBe(false);
        expect(rearPositionReachable(value, 0, {verticalMm: 0, longitudinalMm: -40})).toBe(false);
        expect(rearPositionReachable(value, 0, {verticalMm: 200, longitudinalMm: 0})).toBe(false);
        expect(rearPositionReachable(value, 0, {verticalMm: 300, longitudinalMm: 70})).toBe(false);
        expect(rearPositionReachable(value, 0, {verticalMm: 900, longitudinalMm: 0})).toBe(false);
        expect(rearPositionReachable(value, 0, {verticalMm: -900, longitudinalMm: 0})).toBe(false);
    });

    it("grows the range of motion with the bushing travel and locks the hub at zero travel", () => {
        const value = project();
        const reachable = (vertical: number, longitudinal: number) => rearPositionReachable(value, 0, {verticalMm: vertical, longitudinalMm: longitudinal});
        value.rearHub.trailingArmBushingComplianceMm = 0;
        expect(reachable(0, 0)).toBe(true);
        expect(reachable(30, 0)).toBe(false);
        expect(reachable(0, 3)).toBe(false);
        value.rearHub.trailingArmBushingComplianceMm = 10;
        expect(reachable(0, 25)).toBe(false);
        expect(reachable(150, 0)).toBe(false);
        value.rearHub.trailingArmBushingComplianceMm = 30;
        expect(reachable(0, 25)).toBe(true);
        expect(reachable(150, 0)).toBe(true);
    });

    it("deflects the bushing in proportion to how far the hub sits off its arc", () => {
        const value = project();
        const offsets = [0, 4, 8].map((longitudinal) => solveRearHubSide(value, 0, 0, longitudinal).bushingOffsetMm);
        expect(offsets[0]).toBeCloseTo(0, 7);
        expect(offsets[1]).toBeGreaterThan(offsets[0]);
        expect(offsets[2]).toBeGreaterThan(offsets[1]);
        expect(offsets[2]).toBeLessThanOrEqual(10);
    });

    it("stops a drag at the limit of the reachable range, sliding along the band", () => {
        const value = project();
        let current = {verticalMm: 0, longitudinalMm: 0};
        for (let step = 0; step < 10; step += 1) {
            value.rearSuspension.leftVerticalOffsetMm = current.verticalMm;
            value.rearSuspension.leftLongitudinalOffsetMm = current.longitudinalMm;
            current = acceptedRearPosition(value, 0, {verticalMm: 2000, longitudinalMm: 0});
            expect(rearPositionReachable(value, 0, current)).toBe(true);
        }
        expect(current.verticalMm).toBeGreaterThan(200);
        expect(current.verticalMm).toBeLessThan(260);
    });
});

describe("rear trailing arm in the suspension snapshot", () => {
    it("floats the arm tip within the bushing travel of its chassis mount and rotates its tick with the axial angle", () => {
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
            expect(distance(end, snapshot.trailingArmMounts[side])).toBeLessThanOrEqual(value.rearHub.trailingArmBushingComplianceMm);
        }
        expect(snapshot.rearArmAxialAnglesDeg.trailing).toEqual([0, 0]);
        expect(snapshot.geometryMessage).toBe("");
    });

    it("does not let the trailing axial angle move any pivot", () => {
        const value = project();
        const before = solveSuspension(value);
        value.rearSuspension.leftTrailingArmAxialAngleDeg = 135;
        value.rearSuspension.rightTrailingArmAxialAngleDeg = -720;
        const after = solveSuspension(value);
        expect(after.rearSolution).toEqual(before.rearSolution);
        expect(after.trailingArms).toEqual(before.trailingArms);
        expect(after.rearArmAxialAnglesDeg.trailing).toEqual([135, -720]);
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
        value.rearHub.trailingArmBushingComplianceMm = 0;
        const snapshot = solveSuspension(value);
        expect(snapshot.trailingArms).toBeNull();
        expect(snapshot.geometryMessage).not.toBe("");
    });
});
