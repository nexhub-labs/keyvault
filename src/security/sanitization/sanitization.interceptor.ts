import {
    Injectable,
    NestInterceptor,
    ExecutionContext,
    CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { SanitizationService } from './sanitization.service';

@Injectable()
export class SanitizationInterceptor implements NestInterceptor {
    constructor(private readonly sanitizationService: SanitizationService) { }

    intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
        const request = context.switchToHttp().getRequest();

        // 1. Sanitize Input (XSS Prevention)
        if (request.body && typeof request.body === 'object') {
            request.body = this.sanitizationService.sanitizeInput(request.body);
        }

        // 2. Sanitize Output (Leakage Prevention)
        return next.handle().pipe(
            map((data) => {
                return this.sanitizationService.sanitizeOutput(data);
            }),
        );
    }
}
