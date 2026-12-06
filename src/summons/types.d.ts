export interface IVirtualMinionCombatant {
    readonly isVirtualMinion: boolean;
    readonly tokenDoc: any;
    readonly controllerCombatant: any;
    readonly id: string;
    readonly name: string;
    readonly tokenId: string;
    readonly actor: any;
    readonly img?: string;
    getFlag(scope: string, key: string): any;
}
