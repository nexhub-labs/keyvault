import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
} from "@nestjs/common";
import { Reflector, ModuleRef } from "@nestjs/core";
import {
  TENANCY_ISOLATION_KEY,
  TenancyIsolationOptions,
} from "./tenancy-isolation.decorator";
import { TeamsService } from "../teams/teams.service";
import { FamilyService } from "../family/family.service";
import { ProjectsService } from "../projects/projects.service";

@Injectable()
export class TenancyIsolationGuard implements CanActivate {
  private readonly logger = new Logger(TenancyIsolationGuard.name);

  constructor(
    private reflector: Reflector,
    private moduleRef: ModuleRef,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.get<TenancyIsolationOptions>(
      TENANCY_ISOLATION_KEY,
      context.getHandler(),
    );

    if (!options) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const idKey = options.idParam || "id";
    const resourceId =
      request.params?.[idKey] ||
      request.query?.[idKey] ||
      request.body?.[idKey];

    if (!user) return false;

    // Secure by Default: resourceId is mandatory unless it's a polymorphic VaultItem (which can be a list)
    if (options.resourceType !== "VaultItem" && !resourceId) {
      this.logger.warn(
        `Missing resourceId for ${options.resourceType} validation`,
      );
      return false;
    }

    let isAuthorized = false;

    try {
      if (options.resourceType === "VaultItem") {
        const projectId =
          request.body?.projectId ||
          request.query?.projectId ||
          request.params?.projectId;
        const teamId =
          request.body?.teamId ||
          request.query?.teamId ||
          request.params?.teamId;
        const familyId =
          request.body?.familyId ||
          request.query?.familyId ||
          request.params?.familyId;

        // Validate all provided tenancy contexts. If none provided, it's a personal request (allowed).
        const validations = await Promise.all([
          projectId
            ? this.moduleRef
                .get(ProjectsService, { strict: false })
                .getProjectById(projectId, user.id)
            : Promise.resolve(true),
          teamId
            ? this.moduleRef
                .get(TeamsService, { strict: false })
                .getTeamMembers(teamId, user.id)
            : Promise.resolve(true),
          familyId
            ? this.moduleRef
                .get(FamilyService, { strict: false })
                .getFamily(familyId, user.id)
            : Promise.resolve(true),
        ]);

        isAuthorized = validations.every((res) => !!res);
      } else {
        switch (options.resourceType) {
          case "Team": {
            const teamsService = this.moduleRef.get(TeamsService, {
              strict: false,
            });
            const teamMembers = await teamsService.getTeamMembers(
              resourceId,
              user.id,
            );
            isAuthorized = !!teamMembers;
            break;
          }

          case "Family": {
            const familyService = this.moduleRef.get(FamilyService, {
              strict: false,
            });
            const family = await familyService.getFamily(resourceId, user.id);
            isAuthorized = !!family;
            break;
          }

          case "Project": {
            const projectsService = this.moduleRef.get(ProjectsService, {
              strict: false,
            });
            const project = await projectsService.getProjectById(
              resourceId,
              user.id,
            );
            isAuthorized = !!project;
            break;
          }

          default:
            this.logger.error(
              `Unhandled resourceType: ${options.resourceType}`,
            );
            isAuthorized = false;
        }
      }

      if (!isAuthorized) {
        this.logger.warn(
          `Tenancy violation attempt by ${user.id} on ${options.resourceType} ${resourceId || "N/A"}`,
        );
        throw new ForbiddenException(
          `Access denied: You do not have permission to access this ${options.resourceType}`,
        );
      }

      return true;
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) throw error;
      const err = error instanceof Error ? error : new Error("Unknown error");
      this.logger.error(
        `Error in TenancyIsolationGuard: ${err.message}`,
        err.stack,
      );
      throw new ForbiddenException(
        "Access denied: Tenancy isolation violation",
      );
    }
  }
}
