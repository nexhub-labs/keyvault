import { SetMetadata } from '@nestjs/common';

export const SECURITY_AUDIT_KEY = 'security_audit';

export interface SecurityAuditOptions {
    action: string;
    resourceType: string;
    severity?: 'INFO' | 'WARN' | 'CRITICAL';
}

export const SecurityAudit = (options: SecurityAuditOptions) =>
    SetMetadata(SECURITY_AUDIT_KEY, options);
