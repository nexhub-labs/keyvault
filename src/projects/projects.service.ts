import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { Project, ProjectDocument } from "../schemas/project.schema";
import { Team, TeamDocument } from "../schemas/team.schema";
import { Family, FamilyDocument } from "../schemas/family.schema";
import { PricingService } from "../pricing/pricing.service";

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(Team.name) private teamModel: Model<TeamDocument>,
    @InjectModel(Family.name) private familyModel: Model<FamilyDocument>,
    private readonly pricingService: PricingService,
  ) {}

  async createProject(
    userId: string,
    data: {
      name: string;
      type: "individual" | "team" | "family";
      teamId?: string;
      familyId?: string;
    },
  ) {
    const canCreate = await this.pricingService.canCreateProjectOfType(
      userId,
      data.type,
    );
    if (!canCreate) {
      throw new ForbiddenException(
        `Your current plan does not support more project creations. Please upgrade.`,
      );
    }

    if (data.type === "team" && data.teamId) {
      const team = await this.teamModel.findById(data.teamId);
      if (!team) throw new NotFoundException("Team not found");
      const member = team.members.find((m) => m.userId === userId);
      if (!member) throw new ForbiddenException("Not a member of this team");
      if (member.status !== "active")
        throw new ForbiddenException(
          "Your team membership is suspended. Upgrade the team subscription.",
        );
    } else if (data.type === "family" && data.familyId) {
      const family = await this.familyModel.findById(data.familyId);
      if (!family) throw new NotFoundException("Family not found");
      const member = family.members.find((m) => m.userId === userId);
      if (!member) throw new ForbiddenException("Not a member of this family");
      if (member.status !== "active")
        throw new ForbiddenException(
          "Your family membership is suspended. Upgrade the family subscription.",
        );
    }

    const ownerId =
      data.type === "team"
        ? data.teamId
        : data.type === "family"
          ? data.familyId
          : userId;

    const existingProject = await this.projectModel
      .findOne({
        ownerId,
        type: data.type,
        name: data.name,
      })
      .collation({ locale: "en", strength: 2 });

    if (existingProject) {
      throw new ConflictException(
        `A ${data.type} project named "${data.name}" already exists.`,
      );
    }

    const project = new this.projectModel({
      name: data.name,
      type: data.type,
      ownerId,
      teamId: data.type === "team" ? data.teamId : undefined,
      familyId: data.type === "family" ? data.familyId : undefined,
    });
    return project.save();
  }

  async getMyProjects(userId: string) {
    // Individual projects
    const individual = await this.projectModel
      .find({ ownerId: userId, type: "individual" })
      .exec();

    // Team projects for teams user is in (ACTIVE only)
    const userTeams = await this.teamModel
      .find({
        members: {
          $elemMatch: { userId, status: "active" },
        },
      })
      .exec();
    const teamIds = userTeams.map((t) => t._id.toString());
    const teamProjects = await this.projectModel
      .find({ teamId: { $in: teamIds } })
      .exec();

    // Family projects for families user is in (ACTIVE only)
    const userFamilies = await this.familyModel
      .find({
        members: {
          $elemMatch: { userId, status: "active" },
        },
      })
      .exec();
    const familyIds = userFamilies.map((f) => f._id.toString());
    const familyProjects = await this.projectModel
      .find({ familyId: { $in: familyIds } })
      .exec();

    return [...individual, ...teamProjects, ...familyProjects];
  }

  async getProjectById(
    projectId: string,
    userId: string,
  ): Promise<ProjectDocument> {
    const project = await this.projectModel.findById(projectId).exec();
    if (!project) throw new NotFoundException("Project not found");

    if (project.type === "individual") {
      if (project.ownerId !== userId)
        throw new ForbiddenException(
          "Access denied: You do not own this project",
        );
    } else if (project.type === "team" && project.teamId) {
      const team = await this.teamModel.findById(project.teamId);
      const member = team?.members.find((m) => m.userId === userId);
      if (!member || member.status !== "active")
        throw new ForbiddenException(
          "Access denied: Not an active member of the project team",
        );
    } else if (project.type === "family" && project.familyId) {
      const family = await this.familyModel.findById(project.familyId);
      const member = family?.members.find((m) => m.userId === userId);
      if (!member || member.status !== "active")
        throw new ForbiddenException(
          "Access denied: Not an active member of the project family",
        );
    }

    return project;
  }

  async updateProject(
    userId: string,
    projectId: string,
    data: { name: string },
  ): Promise<ProjectDocument> {
    const project = await this.getProjectById(projectId, userId); // validates ownership/membership

    const existingProject = await this.projectModel
      .findOne({
        ownerId: project.ownerId,
        type: project.type,
        name: data.name,
        _id: { $ne: projectId },
      })
      .collation({ locale: "en", strength: 2 });

    if (existingProject) {
      throw new ConflictException(
        `A ${project.type} project named "${data.name}" already exists.`,
      );
    }

    project.name = data.name;
    return project.save();
  }
}
