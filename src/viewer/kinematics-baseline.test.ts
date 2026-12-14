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

    it("renders five equally spaced spokes and a hub on the outward face of every rim", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const rims = [...builder.wheelRims, ...builder.rearWheelRims];
        const geometries: THREE.BufferGeometry[] = [];
        for (const rim of rims) {
            expect(rim.children).toHaveLength(9);
            for (let index = 0; index < 5; index++) {
                const spoke = rim.children[index];
                expect(spoke).toBeInstanceOf(THREE.Mesh);
                if (!(spoke instanceof THREE.Mesh)) throw new Error("Expected a spoke mesh");
                expect(spoke.rotation.y).toBeCloseTo(index * 2 * Math.PI / 5);
                expect(spoke.position.y).toBeCloseTo(0.46);
                expect(spoke.material).toBe(rim.material);
                expect(spoke.geometry).toBe((rim.children[0] as THREE.Mesh).geometry);
            }
            const hub = rim.children[5];
            expect(hub).toBeInstanceOf(THREE.Mesh);
            if (!(hub instanceof THREE.Mesh)) throw new Error("Expected a wheel hub mesh");
            expect(hub.position.y).toBeCloseTo(0.46);
            geometries.push((rim.children[0] as THREE.Mesh).geometry, hub.geometry);
        }
        const disposals = geometries.map((geometry) => vi.spyOn(geometry, "dispose"));
        for (const diameter of [15, 17]) {
            project.wheelTire.wheelDiameterIn = diameter;
            project.rearSuspension.leftVerticalOffsetMm = diameter === 15 ? 0 : 20;
            const snapshot = solveSuspension(project);
            builder.update(snapshot);
            const normals = [...snapshot.trueHubFaces, ...snapshot.rearWheelFaces!].map((face) =>
                new THREE.Vector3(...face.normal).normalize());
            rims.forEach((rim, index) => {
                const hub = rim.children[5];
                rim.updateMatrixWorld(true);
                const outward = hub.getWorldPosition(new THREE.Vector3()).sub(rim.position);
                expect(outward.distanceTo(normals[index].multiplyScalar(snapshot.tireWidthMm * 0.46))).toBeLessThan(1e-8);
                expect(rim.scale.x).toBeCloseTo(diameter * 25.4 / 2);
            });
        }
        builder.setWheelVisible(false);
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        builder.update(solveSuspension(project));
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        builder.setWheelVisible(true);
        expect(rims.every((rim) => rim.visible)).toBe(true);
        builder.dispose();
        expect(disposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
    });

    it("keeps the rim 12 mm thick across its width as the wheel diameter changes", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const rims = [...builder.wheelRims, ...builder.rearWheelRims];
        let lastDisposals: ReturnType<typeof vi.spyOn>[] = [];
        for (const diameter of [15, 17]) {
            project.wheelTire.wheelDiameterIn = diameter;
            builder.update(solveSuspension(project));
            expect(lastDisposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
            lastDisposals = rims.map((rim) => {
                const [inner, outer, barrel] = rim.children.slice(6);
                if (!(inner instanceof THREE.Mesh) || !(outer instanceof THREE.Mesh)
                    || !(inner.geometry instanceof THREE.RingGeometry)
                    || !(barrel instanceof THREE.Mesh) || !(barrel.geometry instanceof THREE.CylinderGeometry)) {
                    throw new Error("Expected rim lip and barrel meshes");
                }
                expect(inner.position.y).toBe(-0.5);
                expect(outer.position.y).toBe(0.5);
                expect(inner.geometry).toBe(outer.geometry);
                expect(inner.material).toBe(rim.material);
                expect(outer.material).toBe(rim.material);
                expect((inner.geometry.parameters.outerRadius - inner.geometry.parameters.innerRadius) * rim.scale.x)
                    .toBeCloseTo(12);
                expect(barrel.material).toBe(rim.material);
                expect(barrel.scale.x).toBeCloseTo(inner.geometry.parameters.innerRadius);
                expect(barrel.scale.z).toBeCloseTo(inner.geometry.parameters.innerRadius);
                expect(barrel.position.y).toBe(0);
                expect(barrel.scale.y * barrel.geometry.parameters.height * rim.scale.y).toBeCloseTo(project.wheelTire.tireSectionWidthMm);
                return vi.spyOn(inner.geometry, "dispose");
            });
        }
        builder.update(solveSuspension(project));
        expect(lastDisposals.every((dispose) => dispose.mock.calls.length === 0)).toBe(true);
        builder.setWheelVisible(false);
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        builder.dispose();
        expect(lastDisposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
    });

    it("renders rims inside all tires and follows their size, pose, and visibility", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const scene = new THREE.Scene();
        builder.addToScene(scene);
        const rims = [...builder.wheelRims, ...builder.rearWheelRims];
        const tires = [...builder.tireTreads, ...builder.rearTireTreads];
        const sidewalls = [...builder.tireSidewalls, ...builder.rearTireSidewalls];
        const disposals = rims.map((rim) => ({
            geometry: vi.spyOn(rim.geometry, "dispose"),
            material: vi.spyOn(rim.material, "dispose"),
        }));
        expect(rims.every((rim) => scene.children.includes(rim))).toBe(true);
        expect(sidewalls.every((sidewall) => scene.children.includes(sidewall))).toBe(true);

        let previousGeometries: THREE.RingGeometry[] = [];
        let replacedDisposals: ReturnType<typeof vi.spyOn>[] = [];
        for (const diameter of [15, 17]) {
            project.wheelTire.wheelDiameterIn = diameter;
            project.rearSuspension.leftVerticalOffsetMm = diameter === 15 ? 0 : 20;
            const snapshot = solveSuspension(project);
            expect(snapshot.rearWheelFaces).not.toBeNull();
            builder.update(snapshot);
            expect(replacedDisposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
            for (const [index, rim] of rims.entries()) {
                const tire = tires[index];
                const sidewall = sidewalls[index];
                expect(rim.visible).toBe(true);
                expect(rim.position.toArray()).toEqual(tire.position.toArray());
                expect(rim.quaternion.toArray()).toEqual(tire.quaternion.toArray());
                expect(rim.scale.toArray()).toEqual([diameter * 25.4 / 2, snapshot.tireWidthMm, diameter * 25.4 / 2]);
                expect(rim.scale.x).toBeLessThan(tire.scale.x);
                expect(sidewall.visible).toBe(true);
                expect(sidewall.position.toArray()).toEqual(tire.position.toArray());
                expect(sidewall.quaternion.toArray()).toEqual(tire.quaternion.toArray());
                expect(sidewall.scale.toArray()).toEqual(tire.scale.toArray());
                expect(sidewall.children).toHaveLength(2);
                for (const [sideIndex, side] of sidewall.children.entries()) {
                    expect(side).toBeInstanceOf(THREE.Mesh);
                    if (!(side instanceof THREE.Mesh) || !(side.geometry instanceof THREE.RingGeometry)) {
                        throw new Error("Expected a sidewall ring mesh");
                    }
                    expect(side.position.y).toBe(sideIndex === 0 ? -0.5 : 0.5);
                    expect(side.geometry.parameters.innerRadius * tire.scale.x).toBeCloseTo(diameter * 25.4 / 2);
                    expect(side.geometry.parameters.outerRadius * tire.scale.x).toBeCloseTo(snapshot.tireDiameterMm / 2);
                    if (diameter === 17) expect(side.geometry).not.toBe(previousGeometries[index]);
                }
            }
            previousGeometries = sidewalls.map((sidewall) => {
                const side = sidewall.children[0];
                if (!(side instanceof THREE.Mesh) || !(side.geometry instanceof THREE.RingGeometry)) {
                    throw new Error("Expected a sidewall ring mesh");
                }
                return side.geometry;
            });
            replacedDisposals = previousGeometries.map((geometry) => vi.spyOn(geometry, "dispose"));
        }

        builder.setWheelVisible(false);
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => !sidewall.visible)).toBe(true);
        expect(tires.every((tire) => tire.visible)).toBe(true);
        builder.update(solveSuspension(project));
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => !sidewall.visible)).toBe(true);
        builder.setWheelVisible(true);
        expect(rims.every((rim) => rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => sidewall.visible)).toBe(true);

        project.steeringRack.tieRodLengthMm = 1;
        project.rearSuspension.mainArmLengthMm = 1;
        builder.update(solveSuspension(project));
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => !sidewall.visible)).toBe(true);
        builder.setWheelVisible(false);
        builder.setWheelVisible(true);
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        project.steeringRack.tieRodLengthMm = 338;
        project.rearSuspension.mainArmLengthMm = 400;
        builder.update(solveSuspension(project));
        expect(rims.every((rim) => rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => sidewall.visible)).toBe(true);
        builder.setWheelVisible(false);
        project.rearSuspension.mainArmLengthMm = 1;
        builder.update(solveSuspension(project));
        project.rearSuspension.mainArmLengthMm = 400;
        builder.update(solveSuspension(project));
        expect(rims.every((rim) => !rim.visible)).toBe(true);
        expect(sidewalls.every((sidewall) => !sidewall.visible)).toBe(true);
        const sidewallMaterials = sidewalls.map((sidewall) => {
            const side = sidewall.children[0];
            if (!(side instanceof THREE.Mesh) || !(side.material instanceof THREE.Material)) {
                throw new Error("Expected a sidewall material");
            }
            return vi.spyOn(side.material, "dispose");
        });
        builder.dispose();
        expect(replacedDisposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
        expect(sidewallMaterials.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
        for (const disposal of disposals) {
            expect(disposal.geometry).toHaveBeenCalledOnce();
            expect(disposal.material).toHaveBeenCalledOnce();
        }
    });

    it("derives each tick's axial rotation from the hub: zero at rest, changing as the suspension moves", () => {
        const {builder} = makeBuilder();
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Test", "test");
        builder.initialize(calculateGroundStations(project));
        const ticks = () => Array.from(builder.rearTickMarks.geometry.getAttribute("position").array);
        const rest = solveSuspension(project);
        builder.update(rest);
        const restTicks = ticks();
        for (const side of [0, 1] as const) {
            for (let arm = 0; arm < 4; arm++) {
                const index = (side * 8 + arm * 2) * 3;
                expect(restTicks[index + 5] - restTicks[index + 2]).toBeCloseTo(70, 3);
                expect(restTicks[index + 3] - restTicks[index]).toBeCloseTo(0, 6);
                expect(restTicks[index + 4] - restTicks[index + 1]).toBeCloseTo(0, 6);
            }
        }
        project.rearSuspension.leftVerticalOffsetMm = 60;
        const moved = solveSuspension(project);
        expect(moved.rearSolution).not.toBeNull();
        builder.update(moved);
        const movedTicks = ticks();
        for (let arm = 0; arm < 4; arm++) {
            const index = (arm * 2) * 3;
            const start = new THREE.Vector3().fromArray(movedTicks, index);
            const end = new THREE.Vector3().fromArray(movedTicks, index + 3);
            const inner = [moved.rearMounts[0], moved.toeArmMounts[0], moved.camberArmMounts[0], moved.trailingArms![0][1]][arm];
            const outer = [moved.rearSolution!.mainOuterMounts[0], moved.rearSolution!.toeOuterMounts[0],
                moved.camberArmOuterMounts![0], moved.trailingArms![0][2]][arm];
            const axis = new THREE.Vector3(...outer).sub(new THREE.Vector3(...inner)).normalize();
            const tick = end.sub(start);
            expect(tick.length()).toBeCloseTo(70, 3);
            // swing keeps the tick at its rest angle to the arm; only the twist can change its direction about the axis
            const restAxis = new THREE.Vector3(...[rest.rearSolution!.mainOuterMounts[0], rest.rearSolution!.toeOuterMounts[0],
                rest.camberArmOuterMounts![0], rest.trailingArms![0][2]][arm]).sub(new THREE.Vector3(...[rest.rearMounts[0], rest.toeArmMounts[0],
                rest.camberArmMounts[0], rest.trailingArms![0][1]][arm])).normalize();
            expect(tick.dot(axis)).toBeCloseTo(70 * restAxis.z, 3);
        }
        const tickMoved = movedTicks.some((value, i) => Math.abs(value - restTicks[i]) > 0.5);
        expect(tickMoved).toBe(true);
        builder.update(rest);
        expect(ticks().every((value, i) => Math.abs(value - restTicks[i]) < 1e-6)).toBe(true);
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

        for (const [left, right] of [[0, 0], [20, -20], [-20, 20], [0, 0]]) {
            project.rearSuspension.leftVerticalOffsetMm = left;
            project.rearSuspension.rightVerticalOffsetMm = right;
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
                    const expected = new THREE.Vector3(0, 0, 70)
                        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(staticDirection, direction));
                    const tick = tickEnd.sub(tickStart);
                    // hub twist only rotates the tick about the arm axis
                    expect(tick.length()).toBeCloseTo(70, 3);
                    expect(tick.dot(direction)).toBeCloseTo(expected.dot(direction), 3);
                    if (left === 0 && right === 0) {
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
        project.rearSuspension.mainArmLengthMm = 400;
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
        project.rearSuspension.mainArmLengthMm = 400;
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
                expect(camber.position.distanceTo(main.position)).toBeCloseTo(Math.hypot(
                    project.rearHub.camberArmOuterMountForwardOffsetMm,
                    project.rearHub.camberArmOuterMountLateralOffsetMm,
                    project.rearHub.camberArmOuterMountHeightMm,
                ));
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
        project.rearSuspension.mainArmLengthMm = 400;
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
