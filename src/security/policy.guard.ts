import {
    Injectable,
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Inject,
    forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Team, TeamDocument } from '../schemas/team.schema';
import { AuthService } from '../auth/auth.service';

@Injectable()
export class PolicyGuard implements CanActivate {
    constructor(
        @InjectModel(Team.name) private teamModel: Model<TeamDocument>,
        @Inject(forwardRef(() => AuthService))
        private authService: AuthService,
    ) { }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest();
        const user = request.user;
        const teamId = request.body.teamId || request.params.id || request.query.teamId;

        // If no teamId is present, we skip this guard. 
        // Other guards (like TenancyIsolationGuard) handle access control.
        if (!teamId) {
            return true;
        }

        const team = await this.teamModel.findById(teamId).exec();
        if (!team) {
            return true; // Let other guards handle 404
        }

        // Apply Policies
        const { policies } = team;

        if (policies.require2FA) {
            const is2FAEnabled = await this.authService.is2FAEnabled(user.id);
            if (!is2FAEnabled) {
                throw new ForbiddenException(
                    `Access denied. This team requires Two-Factor Authentication to be enabled on your account.`
                );
            }
        }

        return true;
    }
}
