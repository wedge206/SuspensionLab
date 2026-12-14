import {
    controlArmPickupPoints, frontTopMountPoints, steeringRackPivotPoints,
    steeringRackTravelLimitMm, tieRodConstrainedKnucklePoints,
} from "./coordinates";
import {FRONT_GEOMETRY_ERROR_CODES, isGeometryError, REAR_GEOMETRY_ERROR_CODES} from "./geometryError";
import {solveRearHubSide} from "./rearHub";
import {STRUT_TRAVEL_TOLERANCE_MM, strutTravelViolation} from "./strutTravel";
import type {SuspensionProject} from "./types";

export const MAX_CONTROL_ARM_DRAG_ANGLE_RAD = Math.PI / 2;
export type ConstraintViolation = [number, number];

export function frontConstraintViolation(project: SuspensionProject, index: 0 | 1, angle: number): ConstraintViolation {
    const rotationViolation = Math.max(0, Math.abs(angle) - MAX_CONTROL_ARM_DRAG_ANGLE_RAD);
    const rotations: [number, number] = [project.frontControlArm.leftRotationRad, project.frontControlArm.rightRotationRad];
    rotations[index] = angle;
    const pickup = project.frontLowerControlArmPickup;
    const arm = project.frontControlArm;
    const rack = project.steeringRack;
    const top = project.frontTopMount;
    const knuckle = project.wheelKnuckle;
    const points = controlArmPickupPoints(
        pickup.widthMm, pickup.rearWidthMm, pickup.frontHeightMm, pickup.rearHeightMm, pickup.controlArmDepthMm,
        arm.lengthMm, arm.ballJointOffsetMm, rotations[0], rotations[1],
    );
    const rackPivots = steeringRackPivotPoints(rack.widthMm, rack.centerlineHeightMm, rack.centerlineOffsetMm, rack.rackTravelMm);
    const topMounts = frontTopMountPoints(top.widthMm, top.heightMm, top.offsetMm);
    try {
        const solved = tieRodConstrainedKnucklePoints(
            points.ballJoint, rackPivots, topMounts,
            knuckle.steeringPivotHeightMm, knuckle.steeringPivotDepthMm, knuckle.steeringPivotOffsetMm,
            knuckle.strutMountHeightMm, knuckle.strutMountOffsetMm, knuckle.strutMountLocationMm,
            -knuckle.strutMountAngleDeg, rack.tieRodLengthMm, knuckle.strutMinLengthMm, knuckle.strutMaxLengthMm,
        );
        const travelViolation = solved.strutLengths.reduce((violation, length) =>
            violation + strutTravelViolation(length, knuckle.strutMinLengthMm, knuckle.strutMaxLengthMm), 0);
        return [rotationViolation, travelViolation];
    } catch (error) {
        if (isGeometryError(error, FRONT_GEOMETRY_ERROR_CODES)) {
            return [rotationViolation, Number.POSITIVE_INFINITY];
        }
        throw error;
    }
}

export function acceptedFrontAngle(
    project: SuspensionProject, index: 0 | 1, target: number, accepted: number,
    baseline: ConstraintViolation, recoverySign: number,
): number {
    const allowed = (angle: number): boolean => {
        if (recoverySign !== 0 && Math.abs(angle) > MAX_CONTROL_ARM_DRAG_ANGLE_RAD &&
            Math.sign(angle) !== recoverySign) return false;
        const candidate = frontConstraintViolation(project, index, angle);
        return candidate[0] <= baseline[0] + 1e-8 &&
            candidate[1] <= Math.max(baseline[1], STRUT_TRAVEL_TOLERANCE_MM);
    };
    if (allowed(target)) return target;
    const angleDelta = target - accepted;
    let validFraction = 0;
    let invalidFraction = 1;
    for (let iteration = 0; iteration < 30; iteration += 1) {
        const fraction = (validFraction + invalidFraction) / 2;
        if (allowed(accepted + angleDelta * fraction)) validFraction = fraction;
        else invalidFraction = fraction;
    }
    return accepted + angleDelta * validFraction;
}

export interface RearDragOffset {
    longitudinalMm: number;
    verticalMm: number;
}

export function rearPositionReachable(project: SuspensionProject, index: 0 | 1, offset: RearDragOffset): boolean {
    try {
        solveRearHubSide(project, index, offset.verticalMm, offset.longitudinalMm);
        return true;
    } catch (error) {
        if (isGeometryError(error, REAR_GEOMETRY_ERROR_CODES)) return false;
        throw error;
    }
}

export function rearHeightReachable(project: SuspensionProject, index: 0 | 1, offset: number): boolean {
    const rear = project.rearSuspension;
    return rearPositionReachable(project, index, {
        verticalMm: offset,
        longitudinalMm: index === 0 ? rear.leftLongitudinalOffsetMm : rear.rightLongitudinalOffsetMm,
    });
}

const SLIDE_SEARCH_MM = 60;
const SLIDE_STEP_MM = 3;
// Bounds the work for one pointer event; later events continue toward the cursor.
const MAX_DRAG_STEP_MM = 100;

// Nearest reachable longitudinal position at a given height, or null when that height has none nearby.
function nearestReachableLongitudinal(
    project: SuspensionProject, index: 0 | 1, verticalMm: number, longitudinalMm: number,
): number | null {
    const reachable = (x: number) => rearPositionReachable(project, index, {verticalMm, longitudinalMm: x});
    if (reachable(longitudinalMm)) return longitudinalMm;
    for (let distance = SLIDE_STEP_MM; distance <= SLIDE_SEARCH_MM; distance += SLIDE_STEP_MM) {
        for (const direction of [1, -1]) {
            const hit = longitudinalMm + direction * distance;
            if (!reachable(hit)) continue;
            let valid = hit;
            let invalid = hit - direction * SLIDE_STEP_MM;
            for (let iteration = 0; iteration < 20; iteration += 1) {
                const middle = (valid + invalid) / 2;
                if (reachable(middle)) valid = middle;
                else invalid = middle;
            }
            return valid;
        }
    }
    return null;
}

// Moves toward the requested position; when it is unreachable, slides along the edge of the reachable
// region (the hub's range is a narrow band) instead of stopping at the first blocked point.
export function acceptedRearPosition(project: SuspensionProject, index: 0 | 1, requested: RearDragOffset): RearDragOffset {
    const rear = project.rearSuspension;
    const current: RearDragOffset = index === 0
        ? {verticalMm: rear.leftVerticalOffsetMm, longitudinalMm: rear.leftLongitudinalOffsetMm}
        : {verticalMm: rear.rightVerticalOffsetMm, longitudinalMm: rear.rightLongitudinalOffsetMm};
    const reach = rear.mainArmLengthMm * 0.9;
    const minHeight = rear.mainArmInnerMountHeightMm - reach - project.rearHub.mainArmOuterMountStaticHeightMm;
    const maxHeight = rear.mainArmInnerMountHeightMm + reach - project.rearHub.mainArmOuterMountStaticHeightMm;
    const clamp = (value: number, around: number) => Math.max(around - MAX_DRAG_STEP_MM, Math.min(around + MAX_DRAG_STEP_MM, value));
    const clamped = {
        verticalMm: Math.max(minHeight, Math.min(maxHeight, clamp(requested.verticalMm, current.verticalMm))),
        longitudinalMm: clamp(requested.longitudinalMm, current.longitudinalMm),
    };
    const at = (vertical: number): RearDragOffset | null => {
        const longitudinal = nearestReachableLongitudinal(project, index, vertical, clamped.longitudinalMm);
        return longitudinal === null ? null : {verticalMm: vertical, longitudinalMm: longitudinal};
    };
    const direct = at(clamped.verticalMm);
    if (direct) return direct;
    let valid = 0;
    let invalid = 1;
    let best: RearDragOffset = current;
    for (let iteration = 0; iteration < 14; iteration += 1) {
        const middle = (valid + invalid) / 2;
        const found = at(current.verticalMm + (clamped.verticalMm - current.verticalMm) * middle);
        if (found) {
            valid = middle;
            best = found;
        } else invalid = middle;
    }
    return best;
}

export function acceptedRearPositionAlongLine(
    project: SuspensionProject, index: 0 | 1, requested: RearDragOffset,
): RearDragOffset {
    const rear = project.rearSuspension;
    const current: RearDragOffset = index === 0
        ? {verticalMm: rear.leftVerticalOffsetMm, longitudinalMm: rear.leftLongitudinalOffsetMm}
        : {verticalMm: rear.rightVerticalOffsetMm, longitudinalMm: rear.rightLongitudinalOffsetMm};
    const minHeight = rear.mainArmInnerMountHeightMm - rear.mainArmLengthMm - project.rearHub.mainArmOuterMountStaticHeightMm;
    const maxHeight = rear.mainArmInnerMountHeightMm + rear.mainArmLengthMm - project.rearHub.mainArmOuterMountStaticHeightMm;
    const target = {
        verticalMm: Math.max(minHeight, Math.min(maxHeight, requested.verticalMm)),
        longitudinalMm: requested.longitudinalMm,
    };
    let offset = current;
    const interpolate = (fraction: number): RearDragOffset => ({
        verticalMm: current.verticalMm + (target.verticalMm - current.verticalMm) * fraction,
        longitudinalMm: current.longitudinalMm + (target.longitudinalMm - current.longitudinalMm) * fraction,
    });
    const steps = Math.min(2048, Math.max(1, Math.ceil(Math.hypot(
        target.verticalMm - current.verticalMm, target.longitudinalMm - current.longitudinalMm,
    ) / 5)));
    let validFraction = 0;
    for (let step = 1; step <= steps; step += 1) {
        const fraction = step / steps;
        const candidate = interpolate(fraction);
        if (rearPositionReachable(project, index, candidate)) {
            offset = candidate;
            validFraction = fraction;
        } else {
            let invalid = fraction;
            for (let iteration = 0; iteration < 30; iteration += 1) {
                const middle = (validFraction + invalid) / 2;
                if (rearPositionReachable(project, index, interpolate(middle))) validFraction = middle;
                else invalid = middle;
            }
            offset = interpolate(validFraction);
            break;
        }
    }
    return offset;
}

export function acceptedRearOffset(project: SuspensionProject, index: 0 | 1, requested: number): number {
    const rear = project.rearSuspension;
    return acceptedRearPositionAlongLine(project, index, {
        verticalMm: requested,
        longitudinalMm: index === 0 ? rear.leftLongitudinalOffsetMm : rear.rightLongitudinalOffsetMm,
    }).verticalMm;
}

export function clampRackTravel(project: SuspensionProject, requested: number): number {
    const rack = project.steeringRack;
    const limit = steeringRackTravelLimitMm(rack.widthMm, rack.housingWidthMm, rack.steeringLimiterMm);
    return Math.max(-limit, Math.min(limit, requested));
}
