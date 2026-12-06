import type { IVirtualMinionCombatant } from "./types.d.ts";

/**
 * Strategy interface for each tracked minion / companion type
 * (e.g., Summoned Minions, Animal Companions, Familiars, Eidolons).
 */
export interface ICompanionHandler {
    readonly id: string;
    /** Whether actions/reactions for this companion are routed into the controller's shared pool instead of its own pip rows. */
    readonly sharesControllerPool?: boolean;
    /** Whether this companion shares Multiple Attack Penalty (MAP) with its controller (e.g. Eidolon, Mount). */
    readonly sharesControllerMAP?: boolean;
    /** Whether a 1-action default grant (e.g. Mature Animal Companion) is restricted to Stride or Strike. */
    readonly restrictDefaultActionToStrideOrStrike?: boolean;

    /** Whether tracking for this companion/minion type is currently enabled. */
    isEnabled(): boolean;

    /** Whether the given actor/token belongs to this handler's type (and is eligible). */
    matchesActor(actor: any, tokenDoc?: any): boolean;

    /** Whether the given actor/token is controlled by `controllerCombatant` in `combat`. */
    isControlledBy(actor: any, controllerCombatant: any, combat?: any, tokenDoc?: any): boolean;

    /** Finds the controlling combatant in `combat` for the given actor/token. */
    findController(actor: any, combat: any, tokenDoc?: any): any | undefined;

    /** Default number of actions granted at the start of the controller's turn (0 or 1). */
    getDefaultActions(combatant: any): number;

    /** Whether the companion/minion can currently be Commanded/Sustained to receive 2 actions. */
    isEligibleToBeCommanded(combatant: any, isAlreadyCommanded: boolean): boolean;

    /** Optional candidate narrowing when matching a controller's Sustain/Command action. */
    narrowCandidates?(candidates: IVirtualMinionCombatant[], action: any): IVirtualMinionCombatant[];

    /** Optional hook invoked at combat start with non-excluded scene token documents. */
    onCombatStart?(combat: any, tokenDocs: any[]): void;
}
