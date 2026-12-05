export { SummonManager } from "./SummonManager.ts";
export { VirtualMinionCombatant } from "./VirtualMinionCombatant.ts";
export type { ICompanionHandler } from "./ICompanionHandler.ts";
export { SummonedMinionHandler } from "./handlers/SummonedMinionHandler.ts";
export { AnimalCompanionHandler } from "./handlers/AnimalCompanionHandler.ts";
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
    isEidolonTrackingEnabled,
    isEligibleEidolonActor,
    findEidolonController,
    isEidolonControlledByCombatant
} from "./eidolonCompat.ts";
