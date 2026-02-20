import { SetMetadata } from '@nestjs/common';

export const TENANCY_ISOLATION_KEY = 'tenancy_isolation';

export interface TenancyIsolationOptions {
    resourceType: 'Team' | 'Family' | 'Project' | 'VaultItem';
    idParam?: string; // name of the parameter in request.params or request.body
}

export const TenancyIsolation = (options: TenancyIsolationOptions) =>
    SetMetadata(TENANCY_ISOLATION_KEY, options);
