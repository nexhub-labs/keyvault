import { HttpException, HttpStatus, Injectable, Logger, ForbiddenException, BadRequestException } from '@nestjs/common';
import { KeyVault, KeyVaultDocument } from './schemas/keyvault.schema';
import { InjectModel, InjectConnection } from '@nestjs/mongoose';
import { Model, Connection } from 'mongoose';
import * as mongoose from 'mongoose';

import { Team, TeamDocument } from './schemas/team.schema';
import { Project, ProjectDocument } from './schemas/project.schema';
import * as os from 'os';

import { PricingService } from './pricing/pricing.service';
import { SupabaseService } from './supabase/supabase.service';

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @InjectModel(KeyVault.name) private keyVaultModel: Model<KeyVaultDocument>,
    @InjectModel(Team.name) private teamModel: Model<TeamDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    private readonly pricingService: PricingService,
    private readonly supabaseService: SupabaseService,
    @InjectConnection() private readonly connection: Connection,
  ) { }

  async getDetailedHealth() {
    const supabaseHealth = await this.supabaseService.checkHealth();

    // DB status: 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
    const dbStatus = this.connection.readyState;
    const isDbUp = dbStatus === 1;

    const health = {
      status: (isDbUp && supabaseHealth.status === 'healthy') ? 'ok' : 'degraded',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      services: {
        database: {
          status: isDbUp ? 'healthy' : 'unhealthy',
          readyState: dbStatus,
        },
        supabase: supabaseHealth,
      },
      system: {
        memory: process.memoryUsage(),
        loadavg: os.loadavg(),
        platform: os.platform(),
      }
    };

    // If critical services are down, set status to 'down'
    if (!isDbUp) {
      health.status = 'down';
    }

    return health;
  }

  async viewDB(userId: string, filter?: { projectId?: string; teamId?: string; secretType?: string }) {
    const query: mongoose.QueryFilter<KeyVaultDocument> = { userId };

    if (filter?.teamId) {
      // Check if user is member of the team
      const team = await this.teamModel.findById(filter.teamId);
      const isMember = team?.members.some(m => m.userId === userId && m.status === 'active');
      if (!isMember) throw new ForbiddenException('Not a member of this team');

      delete query.userId; // Team secrets are owned by the team ID context
      query.teamId = filter.teamId;
    } else if (filter?.projectId) {
      query.projectId = filter.projectId;
    } else {
      // Return personal secrets if no filter
      query.teamId = { $exists: false };
    }

    if (filter?.secretType) {
      query.secretType = filter.secretType;
    }

    return this.keyVaultModel.find(query).exec();
  }

  async findPW(userId: string, keyName: string, teamId?: string): Promise<KeyVault | null> {
    const query: mongoose.QueryFilter<KeyVaultDocument> = { keyName };
    if (teamId) {
      const team = await this.teamModel.findById(teamId);
      const isMember = team?.members.some(m => m.userId === userId && m.status === 'active');
      if (!isMember) throw new ForbiddenException('Not a member of this team');
      query.teamId = teamId;
    } else {
      query.userId = userId;
      query.teamId = { $exists: false };
    }
    return this.keyVaultModel.findOne(query);
  }


  async createPW(data: Partial<KeyVault>): Promise<KeyVault> {
    try {
      // 1. Check Vault Limit (Enforced via PricingService)
      const currentCount = await this.keyVaultModel.countDocuments({
        userId: data.userId,
        keyName: { $ne: '__VAULT_KEY__' }
      });

      if (data.teamId) {
        const team = await this.teamModel.findById(data.teamId);
        const isMember = team?.members.some(m => m.userId === data.userId && m.status === 'active');
        if (!isMember) throw new ForbiddenException('Not a member of this team');
        // Team limits could be checked here
      } else {
        if (!data.userId) throw new BadRequestException('User ID is required');
        const { reached, limit } = await this.pricingService.isLimitReached(data.userId, currentCount);

        if (reached) {
          throw new HttpException(
            {
              status: HttpStatus.FORBIDDEN,
              error: 'VaultLimitReached',
              message: `Your current plan is limited to ${limit} items. Upgrade to store more.`,
            },
            HttpStatus.FORBIDDEN
          );
        }
      }

      // Check for user/team specific uniqueness
      const existingQuery: mongoose.QueryFilter<KeyVaultDocument> = { keyName: data.keyName };
      if (data.teamId) {
        existingQuery.teamId = data.teamId;
      } else {
        existingQuery.userId = data.userId;
        existingQuery.teamId = { $exists: false };
      }

      const existing = await this.keyVaultModel.findOne(existingQuery);
      if (existing) {
        throw new HttpException('Key name already exists in this scope', HttpStatus.CONFLICT);
      }
      return (await this.keyVaultModel.create(data)) as KeyVaultDocument;
    } catch (error: unknown) {
      const err = error as Error;
      if (error instanceof HttpException) throw error; // Re-throw known HTTP exceptions

      // Log the full error for server-side debugging
      this.logger.error(`Failed to create password: ${err.message}`, err.stack);

      // Return a "clean" error response to the client using specific props
      throw new HttpException(
        {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          error: 'InternalServerError',
          message: 'An unexpected error occurred while processing the vault request.',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async deletePW(userId: string, keyName: string, teamId?: string): Promise<{ deletedCount: number }> {
    const query: mongoose.QueryFilter<KeyVaultDocument> = { keyName };
    if (teamId) {
      const team = await this.teamModel.findById(teamId);
      const isMember = team?.members.some(m => m.userId === userId && m.status === 'active');
      if (!isMember) throw new ForbiddenException('Not a member of this team');
      query.teamId = teamId;
    } else {
      query.userId = userId;
      query.teamId = { $exists: false };
    }
    return this.keyVaultModel.deleteOne(query).exec();
  }

  getHello(): string {
    return 'Hello World!';
  }
}
