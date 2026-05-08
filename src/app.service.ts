import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { KeyVault, KeyVaultDocument } from "./schemas/keyvault.schema";
import { InjectModel, InjectConnection } from "@nestjs/mongoose";
import { Model, Connection } from "mongoose";
import * as mongoose from "mongoose";

import { Team, TeamDocument } from "./schemas/team.schema";
import { Family, FamilyDocument } from "./schemas/family.schema";
import { Project, ProjectDocument } from "./schemas/project.schema";
import * as os from "os";

import { PricingService } from "./pricing/pricing.service";
import { SupabaseService } from "./supabase/supabase.service";

interface Membership {
  userId: string;
  role: string;
  status: string;
}

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @InjectModel(KeyVault.name) private keyVaultModel: Model<KeyVaultDocument>,
    @InjectModel(Team.name) private teamModel: Model<TeamDocument>,
    @InjectModel(Family.name) private familyModel: Model<FamilyDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    private readonly pricingService: PricingService,
    private readonly supabaseService: SupabaseService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async getDetailedHealth() {
    const supabaseHealth = await this.supabaseService.checkHealth();

    // DB status: 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
    const dbStatus = this.connection.readyState;
    const isDbUp = dbStatus === 1;

    const health = {
      status: isDbUp && supabaseHealth.status === "healthy" ? "ok" : "degraded",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      services: {
        database: {
          status: isDbUp ? "healthy" : "unhealthy",
          readyState: dbStatus,
        },
        supabase: supabaseHealth,
      },
      system: {
        memory: process.memoryUsage(),
        loadavg: os.loadavg(),
        platform: os.platform(),
      },
    };

    // If critical services are down, set status to 'down'
    if (!isDbUp) {
      health.status = "down";
    }

    return health;
  }

  async viewDB(
    userId: string,
    filter?: {
      projectId?: string;
      teamId?: string;
      familyId?: string;
      secretType?: string;
    },
  ) {
    const query: mongoose.QueryFilter<KeyVaultDocument> = {
      userId,
      isDeleted: { $ne: true },
    };

    if (filter?.teamId) {
      // Check if user is member of the team
      const team = await this.teamModel.findById(filter.teamId);
      const isMember = team?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember) throw new ForbiddenException("Not a member of this team");

      delete query.userId; // Team secrets are owned by the team ID context
      query.teamId = filter.teamId;
    } else if (filter?.familyId) {
      // Check if user is member of the family
      const family = await this.familyModel.findById(filter.familyId);
      const isMember = family?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember)
        throw new ForbiddenException("Not a member of this family");

      delete query.userId; // Family secrets are owned by the family ID context
      query.familyId = filter.familyId;
    } else if (filter?.projectId) {
      // Defense in Depth: Verify project ownership/membership even if Guard already checked
      const project = await this.projectModel.findById(filter.projectId);
      if (!project) throw new NotFoundException("Project not found");

      if (project.ownerId !== userId) {
        const isTeamMember =
          project.teamId &&
          (await this.teamModel.findById(project.teamId))?.members.some(
            (m: Membership) => m.userId === userId && m.status === "active",
          );
        const isFamilyMember =
          project.familyId &&
          (await this.familyModel.findById(project.familyId))?.members.some(
            (m: Membership) => m.userId === userId && m.status === "active",
          );
        if (!isTeamMember && !isFamilyMember)
          throw new ForbiddenException("Access denied to project");
      }
      query.projectId = filter.projectId;
    } else {
      // Return personal secrets if no filter
      query.teamId = { $exists: false };
      query.familyId = { $exists: false };
    }

    if (filter?.secretType) {
      query.secretType = filter.secretType;
    }

    return this.keyVaultModel.find(query).exec();
  }

  async findPW(
    userId: string,
    keyName: string,
    teamId?: string,
    familyId?: string,
  ): Promise<KeyVault | null> {
    const query: mongoose.QueryFilter<KeyVaultDocument> = {
      keyName,
      isDeleted: { $ne: true },
    };

    if (teamId) {
      const team = await this.teamModel.findById(teamId);
      const isMember = team?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember) throw new ForbiddenException("Not a member of this team");
      query.teamId = teamId;
    } else if (familyId) {
      const family = await this.familyModel.findById(familyId);
      const isMember = family?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember)
        throw new ForbiddenException("Not a member of this family");
      query.familyId = familyId;
    } else {
      query.userId = userId;
      query.teamId = { $exists: false };
      query.familyId = { $exists: false };
    }
    return this.keyVaultModel.findOne(query);
  }

  async createPW(data: Partial<KeyVault>): Promise<KeyVault> {
    try {
      // 0. Validate Tags (Gap #5)
      if (data.tags) {
        if (data.tags.length > 10)
          throw new BadRequestException("Maximum 10 tags allowed");
        for (const tag of data.tags) {
          if (tag.length > 50)
            throw new BadRequestException("Tag length exceeds 50 characters");
          if (!/^[a-zA-Z0-9-]+$/.test(tag))
            throw new BadRequestException(
              `Invalid tag format: ${tag}. Only alphanumeric and hyphens allowed.`,
            );
        }
      }

      // 0.1 Validate Folder
      if (data.folder) {
        if (data.folder.length > 100)
          throw new BadRequestException("Folder path exceeds 100 characters");
        if (!/^[a-zA-Z0-9-/_ ]+$/.test(data.folder)) {
          throw new BadRequestException(
            "Invalid folder format. Only alphanumeric characters, hyphens, underscores, forward slashes, and spaces are allowed.",
          );
        }
      }

      // 1. Validate Project Ownership and Derive Context (Gap #3)
      if (data.projectId) {
        const project = await this.projectModel.findById(data.projectId);
        if (!project) throw new NotFoundException("Project not found");

        // Check ownership (Personal or Team/Family membership)
        if (project.ownerId !== data.userId) {
          const isTeamMember =
            project.teamId &&
            (await this.teamModel.findById(project.teamId))?.members.some(
              (m: Membership) =>
                m.userId === data.userId && m.status === "active",
            );
          const isFamilyMember =
            project.familyId &&
            (await this.familyModel.findById(project.familyId))?.members.some(
              (m: Membership) =>
                m.userId === data.userId && m.status === "active",
            );

          if (!isTeamMember && !isFamilyMember) {
            throw new ForbiddenException("Access denied to project");
          }
        }

        // Derive context from project to prevent client-side pollution
        // We override whatever the client sent if it conflicts with the project's actual context
        if (project.teamId) {
          if (data.teamId && data.teamId !== project.teamId.toString()) {
            throw new BadRequestException(
              "Context mismatch: Project belongs to a different team",
            );
          }
          data.teamId = project.teamId.toString();
          delete data.familyId; // Project can only be one or the other
        } else if (project.familyId) {
          if (data.familyId && data.familyId !== project.familyId.toString()) {
            throw new BadRequestException(
              "Context mismatch: Project belongs to a different family",
            );
          }
          data.familyId = project.familyId.toString();
          delete data.teamId;
        } else {
          // Personal project
          delete data.teamId;
          delete data.familyId;
        }
      }

      // 2. Check Vault Limit (Enforced via PricingService)
      const currentCount = await this.keyVaultModel.countDocuments({
        userId: data.userId,
        keyName: { $ne: "__VAULT_KEY__" },
        isDeleted: false,
      });

      if (data.teamId) {
        const team = await this.teamModel.findById(data.teamId);
        const isMember = team?.members.some(
          (m: Membership) => m.userId === data.userId && m.status === "active",
        );
        if (!isMember)
          throw new ForbiddenException("Not a member of this team");
      } else if (data.familyId) {
        const family = await this.familyModel.findById(data.familyId);
        const isMember = family?.members.some(
          (m: Membership) => m.userId === data.userId && m.status === "active",
        );
        if (!isMember)
          throw new ForbiddenException("Not a member of this family");
      } else {
        if (!data.userId) throw new BadRequestException("User ID is required");
        const { reached, limit } = await this.pricingService.isLimitReached(
          data.userId,
          currentCount,
        );

        if (reached) {
          throw new HttpException(
            {
              status: HttpStatus.FORBIDDEN,
              error: "VaultLimitReached",
              message: `Your current plan is limited to ${limit} items. Upgrade to store more.`,
            },
            HttpStatus.FORBIDDEN,
          );
        }
      }

      // 3. Check for specific uniqueness (Gap #12 scope)
      const existingQuery: mongoose.QueryFilter<KeyVaultDocument> = {
        keyName: data.keyName,
        isDeleted: false,
      };
      if (data.teamId) {
        existingQuery.teamId = data.teamId;
      } else if (data.familyId) {
        existingQuery.familyId = data.familyId;
      } else {
        existingQuery.userId = data.userId;
        existingQuery.teamId = { $exists: false };
        existingQuery.familyId = { $exists: false };
      }

      const existing = await this.keyVaultModel.findOne(existingQuery);
      if (existing) {
        throw new HttpException(
          "Key name already exists in this scope",
          HttpStatus.CONFLICT,
        );
      }
      return (await this.keyVaultModel.create({
        ...data,
        folder: data.folder || "Unassigned",
      })) as KeyVaultDocument;
    } catch (error: unknown) {
      const err = error as Error;
      if (error instanceof HttpException) throw error; // Re-throw known HTTP exceptions

      // Log the full error for server-side debugging
      this.logger.error(`Failed to create password: ${err.message}`, err.stack);

      // Return a "clean" error response to the client using specific props
      throw new HttpException(
        {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          error: "InternalServerError",
          message:
            "An unexpected error occurred while processing the vault request.",
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async updatePW(
    userId: string,
    keyName: string,
    updateData: {
      projectId?: string;
      tags?: string[];
      folder?: string;
      encryptedData?: string;
      iv?: string;
    },
    currentTeamId?: string,
    currentFamilyId?: string,
  ): Promise<KeyVault | null> {
    try {
      // 1. Locate the existing secret using strict tenancy
      const query: mongoose.QueryFilter<KeyVaultDocument> = {
        keyName,
        isDeleted: false,
      };

      if (currentTeamId) {
        const team = await this.teamModel.findById(currentTeamId);
        const isMember = team?.members.some(
          (m: Membership) => m.userId === userId && m.status === "active",
        );
        if (!isMember)
          throw new ForbiddenException("Not a member of this team");
        query.teamId = currentTeamId;
      } else if (currentFamilyId) {
        const family = await this.familyModel.findById(currentFamilyId);
        const isMember = family?.members.some(
          (m: Membership) => m.userId === userId && m.status === "active",
        );
        if (!isMember)
          throw new ForbiddenException("Not a member of this family");
        query.familyId = currentFamilyId;
      } else {
        query.userId = userId;
        query.teamId = { $exists: false };
        query.familyId = { $exists: false };
      }

      const existing = await this.keyVaultModel.findOne(query);
      if (!existing) {
        throw new NotFoundException(
          "Secret not found or access denied in this context",
        );
      }

      // 2. Validate Tags if provided
      if (updateData.tags !== undefined) {
        if (updateData.tags.length > 10)
          throw new BadRequestException("Maximum 10 tags allowed");
        for (const tag of updateData.tags) {
          if (tag.length > 50)
            throw new BadRequestException("Tag length exceeds 50 characters");
          if (!/^[a-zA-Z0-9-]+$/.test(tag))
            throw new BadRequestException(
              `Invalid tag format: ${tag}. Only alphanumeric and hyphens allowed.`,
            );
        }
        existing.tags = updateData.tags;
      }

      // 3. Validate new Project ownership if provided
      if (updateData.projectId !== undefined) {
        if (updateData.projectId === "") {
          // Clear project linkage
          existing.projectId = undefined;
        } else {
          const project = await this.projectModel.findById(
            updateData.projectId,
          );
          if (!project) throw new NotFoundException("Target project not found");

          // Ensure project ownership matches context
          // Industry Standard Enforcement: Prevent context moves WITHOUT re-encryption
          const isContextChange =
            (project.teamId && existing.teamId !== project.teamId.toString()) ||
            (project.familyId &&
              existing.familyId !== project.familyId.toString()) ||
            (!project.teamId &&
              !project.familyId &&
              (existing.teamId || existing.familyId));

          if (isContextChange && !updateData.encryptedData) {
            throw new BadRequestException(
              "Security Violation: Moving a record across contexts (e.g. Personal -> Team) requires client-side re-encryption. Provide New Ciphertext.",
            );
          }

          existing.projectId = updateData.projectId;
        }
      }

      // 4. Atomic Payload Update (Transcoding)
      if (updateData.encryptedData && updateData.iv) {
        existing.encryptedData = updateData.encryptedData;
        existing.iv = updateData.iv;
        this.logger.log(`Vault item ${keyName} transcoded for target context`);
      }

      // 4. Update Folder if provided
      if (updateData.folder !== undefined && updateData.folder !== "") {
        if (updateData.folder.length > 100)
          throw new BadRequestException("Folder path exceeds 100 characters");
        if (!/^[a-zA-Z0-9-/_ ]+$/.test(updateData.folder)) {
          throw new BadRequestException(
            "Invalid folder format. Only alphanumeric characters, hyphens, underscores, forward slashes, and spaces are allowed.",
          );
        }
        existing.folder = updateData.folder;
      } else if (updateData.folder === "") {
        existing.folder = "Unassigned";
      }

      await existing.save();
      return existing;
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      const err = error as Error;
      this.logger.error(
        `Failed to update password metadata: ${err.message}`,
        err.stack,
      );
      throw new HttpException(
        "Internal server error during update",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async deletePW(
    userId: string,
    keyName: string,
    teamId?: string,
    familyId?: string,
  ): Promise<{ modifiedCount: number }> {
    const query: mongoose.QueryFilter<KeyVaultDocument> = {
      keyName,
      isDeleted: false,
    };
    if (teamId) {
      const team = await this.teamModel.findById(teamId);
      const isMember = team?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember) throw new ForbiddenException("Not a member of this team");
      query.teamId = teamId;
    } else if (familyId) {
      const family = await this.familyModel.findById(familyId);
      const isMember = family?.members.some(
        (m: Membership) => m.userId === userId && m.status === "active",
      );
      if (!isMember)
        throw new ForbiddenException("Not a member of this family");
      query.familyId = familyId;
    } else {
      query.userId = userId;
      query.teamId = { $exists: false };
      query.familyId = { $exists: false };
    }

    const result = await this.keyVaultModel
      .updateOne(query, {
        $set: { isDeleted: true, deletedAt: new Date() },
      })
      .exec();

    return { modifiedCount: result.modifiedCount };
  }

  getHello(): string {
    return "Hello World!";
  }
}
