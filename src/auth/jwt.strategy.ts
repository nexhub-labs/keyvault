import { Injectable, Logger } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { passportJwtSecret } from 'jwks-rsa';
import { ConfigService } from '@nestjs/config';

export interface JwtPayload {
    sub: string;
    email: string;
    aud: string;
    role: string;
    [key: string]: unknown;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(private readonly configService: ConfigService) {
        const rawUrl = configService.get<string>('SUPABASE_URL');
        // Remove trailing slash if present to avoid double slashes in constructed URLs
        const supabaseUrl = rawUrl?.replace(/\/$/, '');

        const jwksUri = `${supabaseUrl}/auth/v1/.well-known/jwks.json`;
        const logger = new Logger('JwtStrategy');
        // logger.log(`Initializing JWT Strategy with JWKS URI: ${jwksUri}`);

        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKeyProvider: passportJwtSecret({
                cache: true,
                rateLimit: true,
                jwksRequestsPerMinute: 20, // Increased for bursts during refresh
                jwksUri: jwksUri,
            }),
            audience: 'authenticated',
            issuer: `${supabaseUrl}/auth/v1`,
            algorithms: ['RS256', 'ES256'],
        });
    }

    async validate(payload: JwtPayload) {
        // Passport attaches the result of validate() to request.user
        // The payload contains the decoded JWT claims (sub, email, etc.)
        return {
            id: payload.sub,
            email: payload.email,
            aud: payload.aud,
            role: payload.role,
        };
    }
}
