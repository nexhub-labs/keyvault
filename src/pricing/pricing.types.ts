export type TierType = 'free' | 'individual' | 'family' | 'team';

export interface TierLimits {
    vaultLimit: number;
    canShare: boolean;
    maxFamilySize: number;
    maxTeamSize: number;
    maxLength: number;
    canUseSymbols: boolean;
}
