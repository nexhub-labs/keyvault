import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  forwardRef,
  NotFoundException,
} from "@nestjs/common";
import { TeamsService } from "../teams/teams.service";
import { AuthService } from "../auth/auth.service";

@Injectable()
export class PolicyGuard implements CanActivate {
  constructor(
    @Inject(forwardRef(() => TeamsService))
    private teamsService: TeamsService,
    @Inject(forwardRef(() => AuthService))
    private authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const teamId =
      request.body?.teamId || request.params?.id || request.query?.teamId;

    if (!teamId) return true;

    let team;
    try {
      team = await this.teamsService.getTeam(teamId, user.id);
    } catch (err) {
      if (err instanceof NotFoundException) return true; // Let TenancyIsolationGuard handle 404
      throw err;
    }

    if (team.policies?.require2FA) {
      const is2FAEnabled = await this.authService.is2FAEnabled(user.id);
      if (!is2FAEnabled) {
        throw new ForbiddenException(
          "Access denied. This team requires Two-Factor Authentication to be enabled on your account.",
        );
      }
    }

    return true;
  }
}
