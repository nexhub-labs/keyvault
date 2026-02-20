import {
    Injectable,
    NestInterceptor,
    ExecutionContext,
    CallHandler,
    Logger,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Reflector } from '@nestjs/core';
import { AuditService } from './audit.service';
import { SECURITY_AUDIT_KEY, SecurityAuditOptions } from './security-audit.decorator';
import { PricingService } from '../pricing/pricing.service';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
    private readonly logger = new Logger(AuditInterceptor.name);

    constructor(
        private reflector: Reflector,
        private auditService: AuditService,
        private pricingService: PricingService,
    ) { }

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const options = this.reflector.get<SecurityAuditOptions>(
            SECURITY_AUDIT_KEY,
            context.getHandler(),
        );

        if (!options) {
            return next.handle();
        }

        return next.handle().pipe(
            tap({
                next: async (data) => {
                    await this.processAudit(context, options, 'SUCCESS', data);
                },
                error: async (err) => {
                    await this.processAudit(context, options, 'FAILURE', err);
                },
            }),
        );
    }

    private async processAudit(
        context: ExecutionContext,
        options: SecurityAuditOptions,
        status: string,
        result: unknown,
    ) {
        const request = context.switchToHttp().getRequest();
        const { user, ip, method, url } = request;
        const userAgent = request.headers['user-agent'] || 'unknown';

        if (!user) return;

        // Verify if user is in a tier that supports auditing (Team tier)
        const subscription = await this.pricingService.getUserSubscription(user.id);
        const tier = subscription.tier;
        const isTeamTier = tier === 'team';

        // Secure by Default: We log everything for Team tier. 
        // For others, we log only critical failures or specific security-gated actions.
        if (!isTeamTier && options.severity !== 'CRITICAL') {
            return;
        }

        const entry = {
            userId: user.id,
            action: options.action,
            resourceType: options.resourceType,
            resourceId: request.params.id || request.body.id || request.body.keyName || 'N/A',
            status,
            severity: options.severity || 'INFO',
            actorType: 'USER',
            ipAddress: ip || request.headers['x-forwarded-for'] || 'unknown',
            userAgent,
            metadata: {
                method,
                url,
                teamId: request.body.teamId || request.params.teamId, // Capture Team Context
                // Avoid logging sensitive request body/parameters
                error: status === 'FAILURE' ? (result as Record<string, unknown>)?.message || String(result) : undefined,
            },
        };

        // Asynchronous logging to avoid blocking the response
        this.auditService.log(entry).catch((err) => {
            this.logger.error('Failed to process background audit log', err);
        });
    }
}
