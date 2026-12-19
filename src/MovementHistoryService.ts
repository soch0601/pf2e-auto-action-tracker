import { SocketSender } from "./sockets/SocketSender.ts";
import type { ActorPF2e } from "module-helpers";
import { translate } from "./i18n.ts";

export class MovementHistoryService {
    // Synchronous local storage for history length to prevent race conditions
    private static _historyLengths = new Map<string, number>();
    private static _capturedHistory = new Map<string, any[]>();
    // Tracks the distance covered in the current movement interaction to calculate deltas
    private static _lastInteractionDistance = new Map<string, number>();
    private static _lastCoords = new Map<string, any[]>();
    // Turn-cumulative coordinate stack for tokens without a native combatant._movementHistory (e.g. summoned minions)
    // This does NOT reset on Strike, only on turn start/end, so Move -> Strike -> Ctrl+Z can detect the rollback!
    private static _turnCoords = new Map<string, any[]>();
    // Distance accumulated in native _movementHistory while mounted that should not be charged on dismount
    private static _ignoredDistance = new Map<string, number>();

    static broadcastReset(tokenId?: string) {
        SocketSender.broadcastResetMovementHistory(tokenId);
    }

    /**
     * Resets the manual history capture for a token (called on non-move actions like Strike).
     */
    static resetCapturedHistory(tokenId?: string) {
        if (tokenId) {
            MovementHistoryService._capturedHistory.delete(tokenId);
            MovementHistoryService._lastInteractionDistance.delete(tokenId);
            MovementHistoryService._historyLengths.delete(tokenId);
            MovementHistoryService._lastCoords.delete(tokenId);
        } else {
            MovementHistoryService._capturedHistory.clear();
            MovementHistoryService._lastInteractionDistance.clear();
            MovementHistoryService._historyLengths.clear();
            MovementHistoryService._lastCoords.clear();
            MovementHistoryService._turnCoords.clear();
            MovementHistoryService._ignoredDistance.clear();
        }
    }

    /**
     * Resets the turn-cumulative coordinate stack for a token (called only at start/end of turn or token delete).
     */
    static resetTurnCoords(tokenId?: string) {
        if (tokenId) {
            MovementHistoryService._turnCoords.delete(tokenId);
            MovementHistoryService._ignoredDistance.delete(tokenId);
        } else {
            MovementHistoryService._turnCoords.clear();
            MovementHistoryService._ignoredDistance.clear();
        }
    }

    static getIgnoredDistance(tokenId: string): number {
        return MovementHistoryService._ignoredDistance.get(tokenId) || 0;
    }

    static setIgnoredDistance(tokenId: string, distance: number) {
        if (distance > 0) {
            MovementHistoryService._ignoredDistance.set(tokenId, distance);
        } else {
            MovementHistoryService._ignoredDistance.delete(tokenId);
        }
    }

    static getTurnCoords(tokenId: string): any[] | undefined {
        return MovementHistoryService._turnCoords.get(tokenId);
    }

    static setTurnCoords(tokenId: string, coords: any[]) {
        MovementHistoryService._turnCoords.set(tokenId, coords);
    }

    /**
     * Retrieves the manual history capture for a token.
     */
    static getCapturedHistory(tokenId: string) {
        return MovementHistoryService._capturedHistory.get(tokenId);
    }

    static setCapturedHistory(tokenId: string, captured: any[]) {
        MovementHistoryService._capturedHistory.set(tokenId, captured);
    }

    static getLastInteractionDistance(tokenId: string): number {
        return MovementHistoryService._lastInteractionDistance.get(tokenId) || 0;
    }

    static setLastInteractionDistance(tokenId: string, distance: number) {
        MovementHistoryService._lastInteractionDistance.set(tokenId, distance);
    }

    static getLastCoords(tokenId: string): any[] {
        return MovementHistoryService._lastCoords.get(tokenId) || [];
    }

    static getHistoryLength(tokenId: string): number {
        return MovementHistoryService._historyLengths.get(tokenId) || 0;
    }

    static storeMovement(tokenDoc: any, coordList: any[]) {
        MovementHistoryService._lastCoords.set(tokenDoc.id, coordList);
        MovementHistoryService._historyLengths.set(tokenDoc.id, coordList.length);
    }

    static checkDifficultTerrain(token: any, coordList: any[]): boolean {
        if (!canvas.regions) return false;
        const lastPoint = coordList[coordList.length - 1];
        if (!lastPoint) return false;

        return (canvas.regions as any).placeables.some((r: any) =>
            r.document.behaviors.some((b: any) => !b.disabled && b.type === "environmentFeature") &&
            token.testInsideRegion(r, lastPoint)
        );
    }

    /** Language-safe check for whether a movement segment counts as a Step. */
    static isStep(distance: number, cost: number, mode: string, isDifficult: boolean): boolean {
        return distance === 5 && cost === 1 && !isDifficult && mode === "stride";
    }

    static getMovementLabel(distance: number, cost: number, mode: string, isDifficult: boolean) {
        if (MovementHistoryService.isStep(distance, cost, mode, isDifficult)) {
            return translate("Movement.Step");
        }
        const capitalized = mode.charAt(0).toUpperCase() + mode.slice(1);
        return translate("Movement.Format", { mode: capitalized, distance });
    }

    static getActiveSpeed(actor: ActorPF2e, movementMode: string): number {
        const speed_floor = 5;
        if (!actor.isOfType("creature")) return speed_floor;

        const system = actor.system as any;
        const movement = system.movement;
        const landTypes = new Set(["stride", "land", "walk", "travel"]);

        if (movement?.speeds) {
            const typeKey = landTypes.has(movementMode) ? "land" : movementMode;
            const targetSpeed = movement.speeds[typeKey];
            return targetSpeed?.value || speed_floor;
        }

        const attributes = system.attributes as any;
        const speed = attributes?.speed;
        if (!speed) return speed_floor;

        if (landTypes.has(movementMode)) {
            return speed.total ?? speed_floor;
        }

        const specialSpeed = speed.otherSpeeds?.find((s: any) => s.type === movementMode);
        return specialSpeed?.total ?? speed_floor;
    }

    static measurePath(actor: any, token: any, path: any[], movementMode: string) {
        const { distance } = (canvas.grid as any).measurePath(path, { token });
        const mode = movementMode || "stride";
        const activeSpeed = MovementHistoryService.getActiveSpeed(actor, mode) || 30;
        const cost = Math.ceil(distance / activeSpeed);
        const isDifficult = this.checkDifficultTerrain(token, path);
        const label = this.getMovementLabel(distance, cost, mode, isDifficult);
        const isStep = this.isStep(distance, cost, mode, isDifficult);

        return { distance, cost, isDifficult, label, isStep };
    }

    static getPathData(actor: ActorPF2e, tokenDoc: any, coordList: any[], mode: string) {
        const path = coordList.map(p => ({ x: p.x, y: p.y }));
        const { distance } = (canvas.grid as any).measurePath(path, { token: tokenDoc.object });
        const activeSpeed = MovementHistoryService.getActiveSpeed(actor, mode) || 30;
        const cost = Math.ceil(distance / activeSpeed);
        const isDifficult = this.checkDifficultTerrain(tokenDoc.object, coordList);
        const label = this.getMovementLabel(distance, cost, mode, isDifficult);
        const isStep = this.isStep(distance, cost, mode, isDifficult);

        return { distance, cost, isDifficult, label, isStep };
    }
}
