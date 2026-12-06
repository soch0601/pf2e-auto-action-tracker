export { SummonManager } from "./SummonManager.ts";
export { VirtualMinionCombatant } from "./VirtualMinionCombatant.ts";
export type { ICompanionHandler } from "./ICompanionHandler.ts";
export { SummonedMinionHandler } from "./handlers/SummonedMinionHandler.ts";
export { AnimalCompanionHandler } from "./handlers/AnimalCompanionHandler.ts";
export { FamiliarHandler } from "./handlers/FamiliarHandler.ts";
export { MountHandler } from "./handlers/MountHandler.ts";
export { EidolonHandler } from "./handlers/EidolonHandler.ts";
export {
    SUMMONS_ASSISTANT_ID,
    MINION_ID_PREFIX,
    isSummonsTrackingEnabled,
    isEidolonActor,
    getSummonerInfoFromActor,
    isEligibleSummonedMinionActor,
    isActorSummonedByCombatant
} from "./summonCompat.ts";
export {
    isAnimalCompanionsTrackingEnabled,
    isAnimalCompanionActor,
    isEligibleAnimalCompanionActor,
    isMatureAnimalCompanion,
    detectOwner,
    isAnimalCompanionControlledByCombatant,
    clearOwnerWarningCache
} from "./animalCompanionCompat.ts";
export {
    isFamiliarsTrackingEnabled,
    isFamiliarActor,
    isEligibleFamiliarActor,
    isIndependentFamiliar,
    findFamiliarController,
    isFamiliarControlledByCombatant
} from "./familiarCompat.ts";
export {
    RIDEABLE_MODULE_ID,
    isMountsTrackingEnabled,
    getRideableRiderIds,
    findRiderCombatantForMount,
    isRiderMounted,
    isTokenCurrentlyMount,
    isEligibleMountActor,
    isMountControlledByCombatant,
    hasRideableRidersUpdate,
    capturePrevRideableRiders,
    diffRideableRidersUpdate
} from "./mountCompat.ts";
export {
    isEidolonTrackingEnabled,
    isEligibleEidolonActor,
    findEidolonController,
    isEidolonControlledByCombatant
} from "./eidolonCompat.ts";
