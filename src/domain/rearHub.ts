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
 * chassis mount by a rubber bushing that lets it float up to the bushing travel in any direction.
 *
 * A rigid body pinned at a point and held by three more rigid links has no freedom to move, so the
 * bushing compliance is what makes the suspension travel. For a driven main arm outer mount
 * position (the second coordinate follows from the main arm length) the toe and camber arm lengths
 * leave a one-parameter family of hub orientations. The solver takes the orientation that deflects
 * the bushing least and reports the position unreachable when even that exceeds the bushing travel.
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
    // Distance the trailing arm tip floats from its chassis mount.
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
    longitudinalMm: [number, number];
}

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const LENGTH_TOLERANCE_MM = 1e-9;
const STEP_TOLERANCE_MM = 1e-8;
const BUSHING_TOLERANCE_MM = 1e-6;
const MAX_ITERATIONS = 60;
const MAX_STEP_RAD = 0.35;
const SINGULAR_RATIO = 1e-10;
const INITIAL_CONTINUATION_MM = 8;
const MAX_CONTINUATION_MM = 25;
const MIN_CONTINUATION_MM = 0.02;
const MAX_CONTINUATION_ROTATION_RAD = 0.2;
const CACHE_LIMIT = 64;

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
        bushingOffsetMm: Math.hypot(...subtract(trailingTip, spec.trailingMount)),
    };
}

/**
 * Gauss-Newton on the hub rotation. Every step satisfies the linearised toe and camber length
 * constraints exactly with the smallest rotation, then slides along the remaining free direction
 * to cut the trailing arm tip's distance to its mount. Fixed points are exactly the orientations
 * where the toe and camber arms have their lengths and the bushing deflection is stationary.
 */
function refine(spec: RearHubSideSpec, main: Vec3, start: Mat3): Mat3 | null {
    const links = [
        {local: spec.toeLocal, anchor: spec.toeInner, length: spec.toeLengthMm},
        {local: spec.camberLocal, anchor: spec.camberInner, length: spec.camberLengthMm},
    ];
    let rotation = start;
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
        const residuals: number[] = [];
        const rows: Vec3[] = [];
        for (const link of links) {
            const q = apply(rotation, link.local);
            const d = subtract(add(main, q), link.anchor);
            const distance = Math.hypot(...d);
            if (distance < 1e-9) return null;
            residuals.push(distance - link.length);
            rows.push(cross(q, scale(d, 1 / distance)));
        }
        const [toeRow, camberRow] = rows;
        const toeNorm = dot(toeRow, toeRow);
        const camberNorm = dot(camberRow, camberRow);
        const coupling = dot(toeRow, camberRow);
        const gram = toeNorm * camberNorm - coupling ** 2;
        if (!Number.isFinite(gram) || gram <= SINGULAR_RATIO * toeNorm * camberNorm) return null;
        const toeWeight = (-residuals[0] * camberNorm + residuals[1] * coupling) / gram;
        const camberWeight = (-residuals[1] * toeNorm + residuals[0] * coupling) / gram;
        const particular = add(scale(toeRow, toeWeight), scale(camberRow, camberWeight));
        const free = cross(toeRow, camberRow);
        const tip = apply(rotation, spec.trailingTipLocal);
        const deflection = add(subtract(add(main, tip), spec.trailingMount), cross(particular, tip));
        const slope = cross(free, tip);
        const slopeNorm = dot(slope, slope);
        const along = slopeNorm > SINGULAR_RATIO * dot(free, free) * dot(tip, tip) ? -dot(slope, deflection) / slopeNorm : 0;
        const step = add(particular, scale(free, along));
        const magnitude = Math.hypot(...step);
        if (!Number.isFinite(magnitude)) return null;
        if (Math.max(...residuals.map(Math.abs)) < LENGTH_TOLERANCE_MM && magnitude * Math.hypot(...tip) < STEP_TOLERANCE_MM) {
            return rotation;
        }
        const limited = magnitude > MAX_STEP_RAD ? scale(step, MAX_STEP_RAD / magnitude) : step;
        rotation = orthonormalize(multiply(rotationFromVector(limited), rotation));
    }
    return null;
}

const SEED_ANGLES_RAD = [0, 0.5, -0.5, 1, -1];
const SEEDS: Mat3[] = SEED_ANGLES_RAD.flatMap((yaw) => SEED_ANGLES_RAD.flatMap((pitch) => SEED_ANGLES_RAD.map(
    (roll) => multiply(
        rotationFromVector([0, 0, yaw]),
        multiply(rotationFromVector([0, pitch, 0]), rotationFromVector([roll, 0, 0])),
    ),
)));

// The neutral hub frame is tried first. Otherwise take the seed with the least bushing deflection,
// preferring the orientation closest to neutral among equals.
function seededSolution(spec: RearHubSideSpec, side: 0 | 1, xMm: number, zMm: number): RearHubSideSolution | null {
    const main = mainOuterPoint(spec, side, xMm, zMm);
    const neutral = refine(spec, main, IDENTITY);
    const neutralSolution = neutral && sideSolution(spec, main, neutral);
    if (neutralSolution && neutralSolution.bushingOffsetMm <= spec.bushingTravelMm + BUSHING_TOLERANCE_MM) return neutralSolution;
    let best = neutralSolution;
    for (const seed of SEEDS) {
        const rotation = refine(spec, main, seed);
        if (!rotation) continue;
        const candidate = sideSolution(spec, main, rotation);
        if (!best || candidate.bushingOffsetMm < best.bushingOffsetMm - BUSHING_TOLERANCE_MM ||
            (candidate.bushingOffsetMm < best.bushingOffsetMm + BUSHING_TOLERANCE_MM &&
                rotationAngleRad(rotation) < rotationAngleRad(best.rotation))) {
            best = candidate;
        }
    }
    return best;
}

const seededCache = new Map<string, RearHubSideSolution | null>();

function cachedSeededSolution(spec: RearHubSideSpec, side: 0 | 1, xMm: number, zMm: number): RearHubSideSolution | null {
    const key = JSON.stringify([spec, side, xMm, zMm]);
    if (seededCache.has(key)) return seededCache.get(key) ?? null;
    const solution = seededSolution(spec, side, xMm, zMm);
    if (seededCache.size >= CACHE_LIMIT) seededCache.delete(seededCache.keys().next().value as string);
    seededCache.set(key, solution);
    return solution;
}

// Follows the hub along a straight path in (longitudinal, vertical) travel space so the solution
// stays on the branch of the static pose.
function continueFrom(
    spec: RearHubSideSpec, side: 0 | 1, from: RearHubSideSolution & {x: number; z: number}, toX: number, toZ: number,
): RearHubSideSolution | null {
    const length = Math.hypot(toX - from.x, toZ - from.z);
    let progress = 0;
    let stepMm = INITIAL_CONTINUATION_MM;
    let rotation = from.rotation;
    let main = from.main;
    while (progress < length) {
        const next = Math.min(length, progress + stepMm);
        const fraction = next / length;
        const candidate = mainOuterPoint(spec, side, from.x + (toX - from.x) * fraction, from.z + (toZ - from.z) * fraction);
        const solved = refine(spec, candidate, rotation);
        if (solved && rotationAngleRad(solved, rotation) <= MAX_CONTINUATION_ROTATION_RAD) {
            rotation = solved;
            main = candidate;
            progress = next;
            stepMm = Math.min(MAX_CONTINUATION_MM, stepMm * 1.5);
        } else {
            stepMm /= 2;
            if (stepMm < MIN_CONTINUATION_MM) return null;
        }
    }
    return sideSolution(spec, main, rotation);
}

export function solveRearHubSideFromSpec(
    spec: RearHubSideSpec, side: 0 | 1, staticXMm: number, staticZMm: number, offsetXMm: number, offsetZMm: number,
): RearHubSideSolution {
    let staticPose: RearHubSideSolution | null = null;
    try {
        staticPose = cachedSeededSolution(spec, side, staticXMm, staticZMm);
    } catch (error) {
        if (!(error instanceof GeometryError)) throw error;
    }
    const targetX = staticXMm + offsetXMm;
    const targetZ = staticZMm + offsetZMm;
    let solution: RearHubSideSolution | null;
    if (!staticPose) solution = cachedSeededSolution(spec, side, targetX, targetZ);
    else if (offsetXMm === 0 && offsetZMm === 0) solution = staticPose;
    else solution = continueFrom(spec, side, {...staticPose, x: staticXMm, z: staticZMm}, targetX, targetZ);
    if (!solution || solution.bushingOffsetMm > spec.bushingTravelMm + BUSHING_TOLERANCE_MM) {
        throw new GeometryError("rearArmsUnreachable");
    }
    return solution;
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
    project: SuspensionProject, side: 0 | 1, verticalOffsetMm: number, longitudinalOffsetMm: number,
): RearHubSideSolution {
    const {staticXMm, staticZMm, ...spec} = rearHubSideSpec(project, side);
    return solveRearHubSideFromSpec(spec, side, staticXMm, staticZMm, longitudinalOffsetMm, verticalOffsetMm);
}

export function solveRearHubs(
    project: SuspensionProject,
    offsets: RearHubOffsets = {
        verticalMm: [project.rearSuspension.leftVerticalOffsetMm, project.rearSuspension.rightVerticalOffsetMm],
        longitudinalMm: [project.rearSuspension.leftLongitudinalOffsetMm, project.rearSuspension.rightLongitudinalOffsetMm],
    },
): RearHubSolution {
    const sides = ([0, 1] as const).map((side) => solveRearHubSide(project, side, offsets.verticalMm[side], offsets.longitudinalMm[side]));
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
    return solveRearHubs(project, {verticalMm: [0, 0], longitudinalMm: [0, 0]});
}
