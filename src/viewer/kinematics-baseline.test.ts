import {afterEach, describe, expect, it, vi} from "vitest";
import * as THREE from "three";
import {createProjectFromTemplate, DEFAULT_TEMPLATE_KEY} from "../templates/templates";
import {SceneGeometryBuilder} from "./SceneGeometryBuilder";
import {calculateGroundStations, solveSuspension} from "../domain/kinematics";

describe("viewer kinematics behavior", () => {
    afterEach(() => vi.unstubAllGlobals());

    function makeBuilder() {
        const context = new Proxy({}, {
            get: () => () => {
            }
        });
        vi.stubGlobal("document", {
            createElement: (tag: string) => tag === "canvas"
                ? {width: 0, height: 0, getContext: () => context}
                : {
                    className: "", hidden: false, textContent: "", setAttribute: () => {
                    }
                },
        });
        const notices = vi.fn();
        const alignment = vi.fn();
        return {builder: new SceneGeometryBuilder(notices, alignment), notices, alignment};
    }

    it("rotates each link independently about its current axis without moving the linkage", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        project.rearSuspension.leftVerticalOffsetMm = 20;
        project.rearSuspension.rightVerticalOffsetMm = -20;
        project.rearSuspension.leftLongitudinalOffsetMm = 15;
        const baseline = solveSuspension(project);
        builder.update(baseline);
        const ticksBefore = Array.from(builder.rearTickMarks.geometry.getAttribute("position").array);
        const keys = [
            "leftMainArmAxialAngleDeg", "leftToeArmAxialAngleDeg", "leftCamberArmAxialAngleDeg",
            "rightMainArmAxialAngleDeg", "rightToeArmAxialAngleDeg", "rightCamberArmAxialAngleDeg",
        ] as const;
        for (const [index, key] of keys.entries()) {
            const angle = index % 2 === 0 ? 450 : -450;
            project.rearSuspension[key] = angle;
            const current = solveSuspension(project);
            expect(current.rearSolution).toEqual(baseline.rearSolution);
            expect(current.trailingArms).toEqual(baseline.trailingArms);
            builder.update(current);
            const ticks = builder.rearTickMarks.geometry.getAttribute("position");
            const side = index < 3 ? 0 : 1;
            const arm = index % 3;
            const tickIndex = side * 8 + arm * 2;
            const oldStart = new THREE.Vector3().fromArray(ticksBefore, tickIndex * 3);
            const oldEnd = new THREE.Vector3().fromArray(ticksBefore, (tickIndex + 1) * 3);
            const start = new THREE.Vector3().fromBufferAttribute(ticks, tickIndex);
            const end = new THREE.Vector3().fromBufferAttribute(ticks, tickIndex + 1);
            const inner = [baseline.rearMounts, baseline.toeArmMounts, baseline.camberArmMounts][arm][side];
            const outer = [baseline.rearSolution!.mainOuterMounts, baseline.rearSolution!.toeOuterMounts,
                baseline.rearSolution!.camberOuterMounts][arm][side];
            const axis = new THREE.Vector3(...outer).sub(new THREE.Vector3(...inner)).normalize();
            const expected = oldEnd.sub(oldStart).applyAxisAngle(axis, (angle % 360) * Math.PI / 180);
            expect(start.distanceTo(oldStart)).toBeLessThan(0.001);
            expect(end.sub(start).distanceTo(expected)).toBeLessThan(0.001);
            for (let vertex = 0; vertex < ticks.count; vertex++) {
                if (vertex === tickIndex + 1) continue;
                expect(new THREE.Vector3().fromBufferAttribute(ticks, vertex)
                    .distanceTo(new THREE.Vector3().fromArray(ticksBefore, vertex * 3))).toBeLessThan(0.001);
            }
            project.rearSuspension[key] = 0;
        }
        builder.dispose();
    });

    it("renders eight static and moving arm ticks and preserves their visibility setting", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const scene = new THREE.Scene();
        builder.addToScene(scene);
        expect(scene.children).toContain(builder.rearTickMarks);
        const geometryDispose = vi.spyOn(builder.rearTickMarks.geometry, "dispose");
        const materialDispose = vi.spyOn(builder.rearTickMarks.material, "dispose");

        for (const [left, right, longitudinal] of [[0, 0, 0], [20, -20, 15], [-20, 20, -15], [0, 0, 0]]) {
            project.rearSuspension.leftVerticalOffsetMm = left;
            project.rearSuspension.rightVerticalOffsetMm = right;
            project.rearSuspension.leftLongitudinalOffsetMm = longitudinal;
            const snapshot = solveSuspension(project);
            builder.update(snapshot);
            expect(builder.rearTickMarks.visible).toBe(true);
            const ticks = builder.rearTickMarks.geometry.getAttribute("position");
            expect(ticks.count).toBe(16);
            for (const side of [0, 1] as const) {
                const current = [
                    [snapshot.rearMounts[side], snapshot.rearSolution!.mainOuterMounts[side]],
                    [snapshot.toeArmMounts[side], snapshot.rearSolution!.toeOuterMounts[side]],
                    [snapshot.camberArmMounts[side], snapshot.camberArmOuterMounts![side]],
                    snapshot.trailingArms![side].slice(1),
                ];
                const reference = [
                    [snapshot.rearMounts[side], snapshot.staticRearSolution!.mainOuterMounts[side]],
                    [snapshot.toeArmMounts[side], snapshot.staticRearSolution!.toeOuterMounts[side]],
                    [snapshot.camberArmMounts[side], snapshot.staticRearSolution!.camberOuterMounts[side]],
                    snapshot.staticTrailingArms![side].slice(1),
                ];
                for (let arm = 0; arm < 4; arm++) {
                    const start = new THREE.Vector3(...current[arm][0]);
                    const end = new THREE.Vector3(...current[arm][1]);
                    const midpoint = start.clone().add(end).multiplyScalar(0.5);
                    const index = side * 8 + arm * 2;
                    const tickStart = new THREE.Vector3().fromBufferAttribute(ticks, index);
                    const tickEnd = new THREE.Vector3().fromBufferAttribute(ticks, index + 1);
                    expect(tickStart.distanceTo(midpoint)).toBeLessThan(0.001);
                    const staticDirection = new THREE.Vector3(...reference[arm][1]).sub(new THREE.Vector3(...reference[arm][0])).normalize();
                    const direction = end.sub(start).normalize();
                    const expected = new THREE.Vector3(0, 0, 70);
                    if (arm === 3) {
                        const staticHub = snapshot.staticRearSolution!;
                        const hub = snapshot.rearSolution!;
                        const axis = (main: number[], toe: number[]) =>
                            new THREE.Vector3(toe[0] - main[0], toe[1] - main[1], toe[2] - main[2]).normalize();
                        const vertical = new THREE.Vector3(0, 0, 1);
                        expected.applyAxisAngle(axis(staticHub.mainOuterMounts[side], staticHub.toeOuterMounts[side]), -staticHub.orientations[side].tiltRad)
                            .applyAxisAngle(vertical, -staticHub.orientations[side].yawRad)
                            .applyAxisAngle(vertical, hub.orientations[side].yawRad)
                            .applyAxisAngle(axis(hub.mainOuterMounts[side], hub.toeOuterMounts[side]), hub.orientations[side].tiltRad);
                    } else {
                        expected.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(staticDirection, direction));
                    }
                    expect(tickEnd.sub(tickStart).distanceTo(expected)).toBeLessThan(0.001);
                    if (left === 0 && right === 0 && longitudinal === 0) {
                        expect(expected.distanceTo(new THREE.Vector3(0, 0, 70))).toBeLessThan(1e-8);
                    }
                }
            }
        }
        builder.setRearTickMarksVisible(false);
        builder.update(solveSuspension(project));
        expect(builder.rearTickMarks.visible).toBe(false);
        builder.setRearTickMarksVisible(true);
        expect(builder.rearTickMarks.visible).toBe(true);
        project.rearSuspension.mainArmLengthMm = 1;
        builder.update(solveSuspension(project));
        builder.setRearTickMarksVisible(true);
        expect(builder.rearTickMarks.visible).toBe(false);
        project.rearSuspension.mainArmLengthMm = 370;
        builder.update(solveSuspension(project));
        expect(builder.rearTickMarks.visible).toBe(true);
        builder.dispose();
        expect(geometryDispose).toHaveBeenCalledOnce();
        expect(materialDispose).toHaveBeenCalledOnce();
    });

    it("renders default and changed projects and reports invalid solutions independently", () => {
        const {builder, notices, alignment} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        builder.update(solveSuspension(project));
        expect(builder.pickups[0].position.toArray()).toEqual([650, 465, 250]);
        expect(builder.steeringRackPivots[0].position.toArray()).toEqual([484, 425, 362]);
        expect(builder.rearMainArmOuterMounts[0].visible).toBe(true);
        expect(alignment.mock.lastCall?.[0]).not.toBeNull();
        expect(builder.geometryStatus.hidden).toBe(true);
        expect(notices).not.toHaveBeenCalled();

        project.frontLowerControlArmPickup.widthMm = 500;
        builder.update(solveSuspension(project));
        expect(builder.pickups[0].position.toArray()).toEqual([650, 500, 250]);
        expect(alignment.mock.lastCall?.[0]).not.toBeNull();

        project.rearSuspension.mainArmLengthMm = 1;
        builder.update(solveSuspension(project));
        expect(builder.rearMainArmOuterMounts[0].visible).toBe(false);
        expect(builder.geometryStatus.textContent).toContain("Rear arm lengths cannot reach all outer mounts");
        expect(alignment.mock.lastCall?.[0]).not.toBeNull();

        project.steeringRack.tieRodLengthMm = 1;
        builder.update(solveSuspension(project));
        expect(alignment.mock.lastCall?.[0]).toBeNull();
        expect(builder.geometryStatus.textContent).toContain("Tie Rod Length cannot be satisfied");
        expect(builder.steeringPivots[0].visible).toBe(false);
        expect(builder.geometryStatus.textContent).toContain("Rear arm lengths cannot reach all outer mounts");
        expect(notices.mock.lastCall?.[1]).toBe("error");
        const noticeCount = notices.mock.calls.length;
        builder.update(solveSuspension(project));
        expect(notices).toHaveBeenCalledTimes(noticeCount);
        project.rearSuspension.mainArmLengthMm = 370;
        project.steeringRack.tieRodLengthMm = 338;
        builder.update(solveSuspension(project));
        expect(builder.geometryStatus.hidden).toBe(true);
        expect(notices.mock.lastCall).toEqual(["Suspension geometry is valid.", "success"]);
        builder.setScrubRadiusGeometryVisible(false);
        expect(builder.steeringAxisGroundLines.every((line) => !line.visible)).toBe(true);
        builder.setScrubRadiusGeometryVisible(true);
        expect(builder.steeringAxisGroundLines.every((line) => line.visible)).toBe(true);
        builder.dispose();
    });

    it("renders and updates mirrored camber outer pivots and hides them for unsolved rear geometry", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const scene = new THREE.Scene();
        builder.addToScene(scene);
        const geometryDispose = vi.spyOn(builder.rearCamberArmOuterMounts[0].geometry, "dispose");
        const materialDispose = vi.spyOn(builder.rearCamberArmOuterMounts[0].material, "dispose");
        const faceGeometryDispose = vi.spyOn(builder.rearHubFaces.geometry, "dispose");
        const faceMaterialDispose = vi.spyOn(builder.rearHubFaces.material, "dispose");
        const armGeometryDispose = vi.spyOn(builder.rearCamberArms.geometry, "dispose");
        const armMaterialDispose = vi.spyOn(builder.rearCamberArms.material, "dispose");
        const trailingGeometryDispose = vi.spyOn(builder.rearTrailingArms.geometry, "dispose");
        const trailingMaterialDispose = vi.spyOn(builder.rearTrailingArms.material, "dispose");
        expect(scene.children).toContain(builder.rearHubFaces);
        expect(scene.children).toContain(builder.rearCamberArms);
        expect(scene.children).toContain(builder.rearTrailingArms);
        for (const travel of [0, 20, -20]) {
            project.rearSuspension.leftVerticalOffsetMm = travel;
            const snapshot = solveSuspension(project);
            builder.update(snapshot);
            const edges = builder.rearOuterMountConnections.geometry.getAttribute("position");
            const faces = builder.rearHubFaces.geometry.getAttribute("position");
            const arms = builder.rearCamberArms.geometry.getAttribute("position");
            const trailing = builder.rearTrailingArms.geometry.getAttribute("position");
            expect(edges.count).toBe(12);
            expect(faces.count).toBe(6);
            expect(arms.count).toBe(4);
            expect(trailing.count).toBe(8);
            expect(builder.rearHubFaces.visible).toBe(true);
            expect(builder.rearCamberArms.visible).toBe(true);
            expect(builder.rearTrailingArms.visible).toBe(true);
            for (const side of [0, 1] as const) {
                const main = builder.rearMainArmOuterMounts[side];
                const toe = builder.rearToeArmOuterMounts[side];
                const camber = builder.rearCamberArmOuterMounts[side];
                expect(scene.children).toContain(camber);
                expect(camber.visible).toBe(true);
                const inner = builder.rearCamberArmInnerMounts[side];
                expect(camber.position.distanceTo(inner.position)).toBeCloseTo(project.rearSuspension.camberArmLengthMm);
                expect(camber.position.distanceTo(main.position)).toBeCloseTo(Math.hypot(189, 97));
                for (const [index, vertex] of [inner.position, camber.position].entries()) {
                    for (const [axis, get] of [["x", "getX"], ["y", "getY"], ["z", "getZ"]] as const) {
                        expect(arms[get](side * 2 + index)).toBeCloseTo(vertex[axis], 3);
                    }
                }
                const vertices = [main.position, toe.position, camber.position];
                const [trailingToe, trailingStart, trailingEnd] = snapshot.trailingArms![side];
                for (const [index, vertex] of [trailingToe, trailingStart, trailingStart, trailingEnd].entries()) {
                    for (const [axis, get] of [[0, "getX"], [1, "getY"], [2, "getZ"]] as const) {
                        expect(trailing[get](side * 4 + index)).toBeCloseTo(vertex[axis], 3);
                    }
                }
                for (const [index, vertex] of vertices.entries()) {
                    for (const [axis, get] of [["x", "getX"], ["y", "getY"], ["z", "getZ"]] as const) {
                        expect(faces[get](side * 3 + index)).toBeCloseTo(vertex[axis], 3);
                    }
                }
                for (const [index, vertex] of [main.position, toe.position, toe.position, camber.position, camber.position, main.position].entries()) {
                    for (const [axis, get] of [["x", "getX"], ["y", "getY"], ["z", "getZ"]] as const) {
                        expect(edges[get](side * 6 + index)).toBeCloseTo(vertex[axis], 3);
                    }
                }
            }
        }
        project.rearSuspension.mainArmLengthMm = 1;
        builder.update(solveSuspension(project));
        expect(builder.rearCamberArmOuterMounts.every((mount) => !mount.visible)).toBe(true);
        expect(builder.rearHubFaces.visible).toBe(false);
        expect(builder.rearOuterMountConnections.visible).toBe(false);
        expect(builder.rearCamberArms.visible).toBe(false);
        expect(builder.rearTrailingArms.visible).toBe(false);
        project.rearSuspension.mainArmLengthMm = 370;
        builder.update(solveSuspension(project));
        expect(builder.rearCamberArmOuterMounts.every((mount) => mount.visible)).toBe(true);
        expect(builder.rearHubFaces.visible).toBe(true);
        expect(builder.rearOuterMountConnections.visible).toBe(true);
        expect(builder.rearCamberArms.visible).toBe(true);
        expect(builder.rearTrailingArms.visible).toBe(true);
        builder.dispose();
        expect(geometryDispose).toHaveBeenCalledOnce();
        expect(materialDispose).toHaveBeenCalledOnce();
        expect(faceGeometryDispose).toHaveBeenCalledOnce();
        expect(faceMaterialDispose).toHaveBeenCalledOnce();
        expect(armGeometryDispose).toHaveBeenCalledOnce();
        expect(armMaterialDispose).toHaveBeenCalledOnce();
        expect(trailingGeometryDispose).toHaveBeenCalledOnce();
        expect(trailingMaterialDispose).toHaveBeenCalledOnce();
    });
});
