import {
    rearCamberArmInnerMountPoints, rearMainArmInnerMountPoints, rearToeArmInnerMountPoints,
    rearTrailingArmMountPoints,
} from "./coordinates";
import {GeometryError} from "./geometryError";
import type {SuspensionProject, Vec3} from "./types";

/**
 * Rear hub solver.
 *
 * Each rear hub and its trailing arm are one rigid body. The main, toe and camber arms are
 * fixed-length links between that body and the chassis, and the trailing arm's tip is held at its
 * chassis mount by a rubber bushing that lets it move only vertically, up to the bushing max deflection.
 *
 * With the tip's forward and lateral position pinned, the toe and camber lengths and the main arm
 * length leave one degree of freedom, which is the vertical drive. For each main arm outer mount
 * height the forward position and hub orientation are solved; the height is reachable only while the
 * tip's vertical deflection stays within the max deflection.
 */

export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export interface RearHubSideSpec {
    mainInner: Vec3;
    toeInner: Vec3;
    camberInner: Vec3;
    trailingMount: Vec3;
    mainLengthMm: number;
    toeLengthMm: number;
    camberLengthMm: number;
    bushingTravelMm: number;
    // Hub-fixed points as offsets from the main arm outer mount, in the neutral (unrotated) hub frame.
    toeLocal: Vec3;
    camberLocal: Vec3;
    trailingLocal: Vec3;
    trailingTipLocal: Vec3;
}

export interface RearHubSideSolution {
    main: Vec3;
    toe: Vec3;
    camber: Vec3;
    trailing: Vec3;
    trailingTip: Vec3;
    // Vertical distance the trailing arm tip floats from its chassis mount.
    bushingOffsetMm: number;
    rotation: Mat3;
}

export interface RearHubSolution {
    mainOuterMounts: [Vec3, Vec3];
    toeOuterMounts: [Vec3, Vec3];
    camberOuterMounts: [Vec3, Vec3];
    trailingAttachPoints: [Vec3, Vec3];
    trailingTips: [Vec3, Vec3];
    bushingOffsetsMm: [number, number];
    rotations: [Mat3, Mat3];
}

export interface RearHubOffsets {
    verticalMm: [number, number];
}

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const LENGTH_TOLERANCE_MM = 1e-9;
const BUSHING_TOLERANCE_MM = 1e-6;
const MAX_ITERATIONS = 60;
const MAX_STEP_RAD = 0.35;
const INITIAL_CONTINUATION_MM = 8;
const MAX_CONTINUATION_MM = 25;
const MIN_CONTINUATION_MM = 0.02;
const MAX_CONTINUATION_ROTATION_RAD = 0.2;
const MAX_STEP_MM = 25;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];

function multiply(a: Mat3, b: Mat3): Mat3 {
    const out: number[] = [];
    for (let row = 0; row < 3; row += 1) {
        for (let column = 0; column < 3; column += 1) {
            out.push(a[row * 3] * b[column] + a[row * 3 + 1] * b[3 + column] + a[row * 3 + 2] * b[6 + column]);
        }
    }
    return out as unknown as Mat3;
}

function apply(matrix: Mat3, v: Vec3): Vec3 {
    return [
        matrix[0] * v[0] + matrix[1] * v[1] + matrix[2] * v[2],
        matrix[3] * v[0] + matrix[4] * v[1] + matrix[5] * v[2],
        matrix[6] * v[0] + matrix[7] * v[1] + matrix[8] * v[2],
    ];
}

function rotationFromVector(vector: Vec3): Mat3 {
    const angle = Math.hypot(...vector);
    if (angle < 1e-15) return IDENTITY;
    const x = vector[0] / angle;
    const y = vector[1] / angle;
    const z = vector[2] / angle;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;
    return [
        t * x * x + c, t * x * y - s * z, t * x * z + s * y,
        t * x * y + s * z, t * y * y + c, t * y * z - s * x,
        t * x * z - s * y, t * y * z + s * x, t * z * z + c,
    ];
}

export function rotationAngleRad(from: Mat3, to: Mat3 = IDENTITY): number {
    // trace(toᵀ·from) = Σ to[i]·from[i]
    let trace = 0;
    for (let index = 0; index < 9; index += 1) trace += from[index] * to[index];
    return Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2)));
}

function orthonormalize(matrix: Mat3): Mat3 {
    const normalize = (v: Vec3): Vec3 => scale(v, 1 / Math.hypot(...v));
    const c0 = normalize([matrix[0], matrix[3], matrix[6]]);
    const raw1: Vec3 = [matrix[1], matrix[4], matrix[7]];
    const c1 = normalize(subtract(raw1, scale(c0, dot(c0, raw1))));
    const c2 = cross(c0, c1);
    return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
}

function mainOuterPoint(spec: RearHubSideSpec, side: 0 | 1, xMm: number, zMm: number): Vec3 {
    const lateralSquared = spec.mainLengthMm ** 2 - xMm ** 2 - (zMm - spec.mainInner[2]) ** 2;
    if (lateralSquared < -1e-8) throw new GeometryError("rearArmsUnreachable");
    return [
        spec.mainInner[0] + xMm,
        spec.mainInner[1] + (side === 0 ? 1 : -1) * Math.sqrt(Math.max(0, lateralSquared)),
        zMm,
    ];
}

function hubPoint(main: Vec3, rotation: Mat3, local: Vec3): Vec3 {
    return add(main, apply(rotation, local));
}

function sideSolution(spec: RearHubSideSpec, main: Vec3, rotation: Mat3): RearHubSideSolution {
    const trailingTip = hubPoint(main, rotation, spec.trailingTipLocal);
    return {
        main, rotation, trailingTip,
        toe: hubPoint(main, rotation, spec.toeLocal),
        camber: hubPoint(main, rotation, spec.camberLocal),
        trailing: hubPoint(main, rotation, spec.trailingLocal),
        bushingOffsetMm: Math.abs(trailingTip[2] - spec.trailingMount[2]),
    };
}

interface Pose {
    x: number;
    rotation: Mat3;
}

// Residuals of the four constraints that fix the pose at a given main arm outer mount height: the toe
// and camber arm lengths, and the trailing arm tip's forward and lateral position at its chassis mount.
function residualsAt(spec: RearHubSideSpec, side: 0 | 1, zMm: number, pose: Pose): number[] | null {
    let main: Vec3;
    try {
        main = mainOuterPoint(spec, side, pose.x, zMm);
    } catch (error) {
        if (error instanceof GeometryError) return null;
        throw error;
    }
    const tip = hubPoint(main, pose.rotation, spec.trailingTipLocal);
    return [
        Math.hypot(...subtract(hubPoint(main, pose.rotation, spec.toeLocal), spec.toeInner)) - spec.toeLengthMm,
        Math.hypot(...subtract(hubPoint(main, pose.rotation, spec.camberLocal), spec.camberInner)) - spec.camberLengthMm,
        tip[0] - spec.trailingMount[0],
        tip[1] - spec.trailingMount[1],
    ];
}

function solveLinear4(matrix: number[][], rhs: number[]): number[] | null {
    const a = matrix.map((row, index) => [...row, rhs[index]]);
    for (let column = 0; column < 4; column += 1) {
        let pivot = column;
        for (let row = column + 1; row < 4; row += 1) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
        if (Math.abs(a[pivot][column]) < 1e-12) return null;
        [a[column], a[pivot]] = [a[pivot], a[column]];
        for (let row = column + 1; row < 4; row += 1) {
            const factor = a[row][column] / a[column][column];
            for (let k = column; k < 5; k += 1) a[row][k] -= factor * a[column][k];
        }
    }
    const result = [0, 0, 0, 0];
    for (let row = 3; row >= 0; row -= 1) {
        let sum = a[row][4];
        for (let k = row + 1; k < 4; k += 1) sum -= a[row][k] * result[k];
        result[row] = sum / a[row][row];
    }
    return result;
}

const apply4 = (pose: Pose, update: number[]): Pose => ({
    x: pose.x + update[0],
    rotation: orthonormalize(multiply(rotationFromVector([update[1], update[2], update[3]]), pose.rotation)),
});

/**
 * Newton's method on the main arm outer mount's forward position and the hub rotation. The tip's
 * forward and lateral position are pinned, so the four constraints determine the pose for each height.
 */
function refine(spec: RearHubSideSpec, side: 0 | 1, zMm: number, start: Pose): Pose | null {
    const step = 1e-6;
    let pose = start;
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
        const base = residualsAt(spec, side, zMm, pose);
        if (!base) return null;
        if (Math.max(...base.map(Math.abs)) < LENGTH_TOLERANCE_MM) return pose;
        const jacobian: number[][] = [[], [], [], []];
        for (let column = 0; column < 4; column += 1) {
            const probe = [0, 0, 0, 0];
            probe[column] = step;
            const shifted = residualsAt(spec, side, zMm, apply4(pose, probe));
            if (!shifted) return null;
            for (let row = 0; row < 4; row += 1) jacobian[row][column] = (shifted[row] - base[row]) / step;
        }
        const update = solveLinear4(jacobian, base.map((value) => -value));
        if (!update || !update.every(Number.isFinite)) return null;
        const size = Math.max(Math.abs(update[0]) / MAX_STEP_MM, Math.hypot(update[1], update[2], update[3]) / MAX_STEP_RAD);
        pose = apply4(pose, size > 1 ? update.map((value) => value / size) : update);
    }
    const final = residualsAt(spec, side, zMm, pose);
    return final && Math.max(...final.map(Math.abs)) < LENGTH_TOLERANCE_MM * 100 ? pose : null;
}

function poseSolution(spec: RearHubSideSpec, side: 0 | 1, zMm: number, pose: Pose): RearHubSideSolution {
    return sideSolution(spec, mainOuterPoint(spec, side, pose.x, zMm), pose.rotation);
}

// Follows the hub in height from the static pose so the solution stays on the static pose's branch.
function continueFrom(spec: RearHubSideSpec, side: 0 | 1, fromZ: number, from: Pose, toZ: number): Pose | null {
    const length = Math.abs(toZ - fromZ);
    let progress = 0;
    let stepMm = INITIAL_CONTINUATION_MM;
    let pose = from;
    while (progress < length) {
        const next = Math.min(length, progress + stepMm);
        const solved = refine(spec, side, fromZ + Math.sign(toZ - fromZ) * next, pose);
        if (solved && rotationAngleRad(solved.rotation, pose.rotation) <= MAX_CONTINUATION_ROTATION_RAD &&
            Math.abs(solved.x - pose.x) <= MAX_CONTINUATION_MM) {
            pose = solved;
            progress = next;
            stepMm = Math.min(MAX_CONTINUATION_MM, stepMm * 1.5);
        } else {
            stepMm /= 2;
            if (stepMm < MIN_CONTINUATION_MM) return null;
        }
    }
    return pose;
}

// The vertical drive fixes the whole pose; the forward position of the main arm outer mount is a result.
export function solveRearHubSideFromSpec(
    spec: RearHubSideSpec, side: 0 | 1, staticXMm: number, staticZMm: number, offsetZMm: number,
): RearHubSideSolution & {longitudinalOffsetMm: number} {
    const targetZ = staticZMm + offsetZMm;
    const staticPose = refine(spec, side, staticZMm, {x: staticXMm, rotation: IDENTITY});
    const pose = staticPose && (offsetZMm === 0 ? staticPose : continueFrom(spec, side, staticZMm, staticPose, targetZ));
    const solution = pose && poseSolution(spec, side, targetZ, pose);
    if (!solution || solution.bushingOffsetMm > spec.bushingTravelMm + BUSHING_TOLERANCE_MM) {
        throw new GeometryError("rearArmsUnreachable");
    }
    return {...solution, longitudinalOffsetMm: pose.x - staticXMm};
}



export function rearHubSideSpec(project: SuspensionProject, side: 0 | 1): RearHubSideSpec & {staticXMm: number; staticZMm: number} {
    const rear = project.rearSuspension;
    const hub = project.rearHub;
    const mainInner = rearMainArmInnerMountPoints(rear.frontToRearLengthMm, rear.mainArmInnerMountWidthMm, rear.mainArmInnerMountHeightMm);
    const toeInner = rearToeArmInnerMountPoints(
        mainInner, rear.toeArmInnerMountWidthMm, rear.toeArmInnerMountHeightMm, rear.toeArmMainArmWidthMm,
    );
    const camberInner = rearCamberArmInnerMountPoints(
        mainInner, rear.camberArmInnerMountHeightMm, rear.camberArmInnerMountForwardOffsetMm, rear.camberArmInnerMountWidthMm,
    );
    const trailingMount = rearTrailingArmMountPoints(
        mainInner, hub.trailingArmMountWidthMm, hub.trailingArmMountHeightMm, hub.trailingArmMountForwardOffsetMm,
    );
    // Lateral offsets are positive inward, which is -y on the left side and +y on the right.
    const inward = side === 0 ? -1 : 1;
    const toeLocal: Vec3 = [
        hub.toeArmOuterMountForwardOffsetMm, inward * hub.toeArmOuterMountLateralOffsetMm, hub.toeArmOuterMountHeightOffsetMm,
    ];
    // The trailing arm starts beside the toe arm's outer mount and runs forward by its length.
    const trailingLocal: Vec3 = [
        toeLocal[0], toeLocal[1] + inward * hub.trailingArmLateralOffsetMm, toeLocal[2] + hub.trailingArmHeightMm,
    ];
    const trailingTipLocal: Vec3 = [trailingLocal[0] + hub.trailingArmLengthMm, trailingLocal[1], trailingLocal[2]];
    return {
        mainInner: mainInner[side], toeInner: toeInner[side], camberInner: camberInner[side], trailingMount: trailingMount[side],
        mainLengthMm: rear.mainArmLengthMm, toeLengthMm: rear.toeArmLengthMm, camberLengthMm: rear.camberArmLengthMm,
        bushingTravelMm: hub.trailingArmBushingMaxDeflectionMm,
        toeLocal,
        camberLocal: [
            hub.camberArmOuterMountForwardOffsetMm, inward * hub.camberArmOuterMountLateralOffsetMm, hub.camberArmOuterMountHeightMm,
        ],
        trailingLocal,
        trailingTipLocal,
        staticXMm: trailingMount[side][0] - trailingTipLocal[0] - mainInner[side][0],
        staticZMm: hub.mainArmOuterMountStaticHeightMm,
    };
}

export function solveRearHubSide(
    project: SuspensionProject, side: 0 | 1, verticalOffsetMm: number,
): RearHubSideSolution & {longitudinalOffsetMm: number} {
    const {staticXMm, staticZMm, ...spec} = rearHubSideSpec(project, side);
    return solveRearHubSideFromSpec(spec, side, staticXMm, staticZMm, verticalOffsetMm);
}

export function solveRearHubs(
    project: SuspensionProject,
    offsets: RearHubOffsets = {
        verticalMm: [project.rearSuspension.leftVerticalOffsetMm, project.rearSuspension.rightVerticalOffsetMm],
    },
): RearHubSolution {
    const sides = ([0, 1] as const).map((side) => solveRearHubSide(project, side, offsets.verticalMm[side]));
    const pair = <T>(pick: (side: RearHubSideSolution) => T): [T, T] => [pick(sides[0]), pick(sides[1])];
    return {
        mainOuterMounts: pair((side) => side.main),
        toeOuterMounts: pair((side) => side.toe),
        camberOuterMounts: pair((side) => side.camber),
        trailingAttachPoints: pair((side) => side.trailing),
        trailingTips: pair((side) => side.trailingTip),
        bushingOffsetsMm: pair((side) => side.bushingOffsetMm),
        rotations: pair((side) => side.rotation),
    };
}

export function solveStaticRearHubs(project: SuspensionProject): RearHubSolution {
    return solveRearHubs(project, {verticalMm: [0, 0]});
}

export interface RearHubWheelGeometry {
    heightPoint: Vec3;
    center: Vec3;
    normal: Vec3;
    circle: Vec3[];
}

/**
 * Wheel mounting face of a rear hub. At the static pose the hub height point sits straight above the
 * midpoint of the main and toe outer mounts, and the hub centre lies the hub spacing outward from it.
 * Those points are fixed to the rigid hub, so they follow its rotation and translation.
 */
export function rearHubWheelGeometry(
    solution: RearHubSolution,
    staticSolution: RearHubSolution,
    side: 0 | 1,
    hubHeightMm: number,
    hubSpacingMm: number,
    diameterMm = 100,
    segments = 48,
): RearHubWheelGeometry {
    const staticMain = staticSolution.mainOuterMounts[side];
    const staticToe = staticSolution.toeOuterMounts[side];
    const outward = staticMain[1] < 0 ? -1 : 1;
    const main = solution.mainOuterMounts[side];
    const rotation = solution.rotations[side];
    const staticRotation = staticSolution.rotations[side];
    const staticTranspose: Mat3 = [
        staticRotation[0], staticRotation[3], staticRotation[6],
        staticRotation[1], staticRotation[4], staticRotation[7],
        staticRotation[2], staticRotation[5], staticRotation[8],
    ];
    const toWorld = (staticVector: Vec3): Vec3 => apply(rotation, apply(staticTranspose, staticVector));
    const point = (staticVector: Vec3): Vec3 => {
        const moved = toWorld(staticVector);
        return [main[0] + moved[0], main[1] + moved[1], main[2] + moved[2]];
    };
    const heightOffset: Vec3 = [
        (staticToe[0] - staticMain[0]) / 2, (staticToe[1] - staticMain[1]) / 2,
        (staticToe[2] - staticMain[2]) / 2 + hubHeightMm,
    ];
    const heightPoint = point(heightOffset);
    const center = point([heightOffset[0], heightOffset[1] + outward * hubSpacingMm, heightOffset[2]]);
    const normal = toWorld([0, outward, 0]);
    const tangent = toWorld([1, 0, 0]);
    const bitangent: Vec3 = [
        normal[1] * tangent[2] - normal[2] * tangent[1],
        normal[2] * tangent[0] - normal[0] * tangent[2],
        normal[0] * tangent[1] - normal[1] * tangent[0],
    ];
    const radius = diameterMm / 2;
    const circle = Array.from({length: segments}, (_, index): Vec3 => {
        const angle = 2 * Math.PI * index / segments;
        const c = radius * Math.cos(angle), s = radius * Math.sin(angle);
        return [
            center[0] + c * tangent[0] + s * bitangent[0],
            center[1] + c * tangent[1] + s * bitangent[1],
            center[2] + c * tangent[2] + s * bitangent[2],
        ];
    });
    return {heightPoint, center, normal, circle};
}
