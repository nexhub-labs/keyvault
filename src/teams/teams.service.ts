import { Injectable, NotFoundException, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Team, TeamDocument } from '../schemas/team.schema';
import { TeamKey, TeamKeyDocument } from '../schemas/team-keys.schema';
import { Otp, OtpDocument } from '../schemas/otp.schema';
import { SupabaseService } from '../supabase/supabase.service';
import { EmailService } from '../email/email.service';
import { PricingService } from '../pricing/pricing.service';
import { RecoveryService } from '../recovery/recovery.service';
import * as crypto from 'crypto';

@Injectable()
export class TeamsService {
    constructor(
        @InjectModel(Team.name) private readonly teamModel: Model<TeamDocument>,
        @InjectModel(TeamKey.name) private readonly memberKeyModel: Model<TeamKeyDocument>,
        @InjectModel(Otp.name) private readonly otpModel: Model<OtpDocument>,
        private readonly supabaseService: SupabaseService,
        private readonly emailService: EmailService,
        private readonly pricingService: PricingService,
        private readonly recoveryService: RecoveryService,
    ) { }

    async createTeam(userId: string, name: string) {
        const canCreate = await this.pricingService.canCreateTeams(userId);
        if (!canCreate) {
            throw new ForbiddenException('Your current plan does not support team creation. Please upgrade.');
        }

        return this.teamModel.create({
            name,
            ownerId: userId,
            members: [{ userId, role: 'OWNER' }],
        });
    }

    async getMyTeams(userId: string) {
        return this.teamModel.find({ 'members.userId': userId }).exec();
    }

    async getTeam(teamId: string, userId: string) {
        const team = await this.teamModel.findById(teamId);
        if (!team) throw new NotFoundException('Team not found');

        // Verify Membership (IDOR Prevention)
        const isMember = team.members.some(m => m.userId === userId);
        if (!isMember) throw new ForbiddenException('Access denied. You are not a member of this team.');

        return team;
    }

    async getTeamMembers(teamId: string, userId: string) {
        const team = await this.getTeam(teamId, userId);
        return team.members;
    }

    async inviteMember(teamId: string, inviterId: string, email: string, role: string) {
        const team = await this.getTeam(teamId, inviterId);

        // Verify Perms
        const inviter = team.members.find(m => m.userId === inviterId);
        if (!inviter || !['OWNER', 'ADMIN'].includes(inviter.role)) {
            throw new ForbiddenException('Only admins can invite members');
        }

        // 1. Resolve User
        const user = await this.supabaseService.getUserByEmail(email);
        if (!user) {
            throw new NotFoundException('User not found. They must be registered with KeyVault first.');
        }

        // 2. Check if already member
        const exists = team.members.some(m => m.userId === user.id);
        if (exists) throw new ConflictException('User is already in the team');

        // 3. Enforce Team Size Limits (Audit Finding remediation)
        const { reached, limit } = await this.pricingService.isTeamSizeLimitReached(team.ownerId, team.members.length);
        if (reached) {
            throw new ForbiddenException(`Member limit reached. Your current plan allows up to ${limit} members.`);
        }

        // 4. Add to members (status: invited)
        await this.teamModel.updateOne(
            { _id: teamId },
            {
                $push: {
                    members: {
                        userId: user.id,
                        role,
                        status: 'invited'
                    }
                }
            }
        );

        // 4. Send Email
        // 4. Generate & Send OTP
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const hashedCode = crypto.createHash('sha256').update(otpCode).digest('hex');
        const purpose = `team_invite:${teamId}`;

        // Invalidate old OTPs
        await this.otpModel.updateMany({ userId: user.id, purpose, used: false }, { used: true });

        // Store new OTP
        await this.otpModel.create({
            userId: user.id,
            code: hashedCode,
            purpose,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours for invite? Or shorter? Let's say 24h for invites.
        });

        const inviterName = 'KeyVault Admin';
        // We reuse the generic OTP email or create a specific one? 
        // User asked to use "OTP system". 
        // Let's use a specific email content but passing the OTP.
        await this.emailService.sendTeamInvitation(email, team.name, inviterName, otpCode);

        return { message: 'Invitation OTP sent' };
    }

    async storeTeamKey(teamId: string, operatorId: string, targetUserId: string, data: { encryptedTeamKey: string; iv: string }) {
        const team = await this.getTeam(teamId, operatorId);

        // Authorization: Admin storing for anyone, OR user storing for themselves
        const operator = team.members.find(m => m.userId === operatorId);
        const isSelf = operatorId === targetUserId;
        if (!operator) {
            throw new ForbiddenException('Operator is not a member of this team');
        }
        const isAdmin = ['OWNER', 'ADMIN'].includes(operator.role);

        if (!isSelf && !isAdmin) {
            throw new ForbiddenException('Insufficient permissions to store team key for another user');
        }

        return this.memberKeyModel.findOneAndUpdate(
            { teamId, userId: targetUserId },
            { $set: data },
            { upsert: true, new: true }
        );
    }

    async getTeamKey(teamId: string, userId: string) {
        const team = await this.getTeam(teamId, userId);
        const member = team.members.find(m => m.userId === userId);

        if (!member || member.status === 'suspended') {
            throw new ForbiddenException('Access denied. Your team membership is suspended or inactive.');
        }

        const key = await this.memberKeyModel.findOne({ teamId, userId });
        if (!key) throw new NotFoundException('Team key not found');
        return key;
    }

    async getTeamPublicKeys(teamId: string, userId: string) {
        const team = await this.getTeam(teamId, userId);
        const userIds = team.members.map(m => m.userId);

        // Fetching UserKeys from RecoveryService or directly via Model if needed
        // Assuming RecoveryService has a method or we use the model here.
        // Let's use RecoveryService for consistency if it's available.
        const publicKeys = [];
        for (const uid of userIds) {
            const keys = await this.recoveryService.getUserKeys(uid);
            if (keys?.publicKey) {
                publicKeys.push({ userId: uid, publicKey: keys.publicKey });
            }
        }
        return publicKeys;
    }

    async updatePolicies(teamId: string, adminId: string, policies: { require2FA?: boolean; requireStrongPasswords?: boolean }) {
        const team = await this.getTeam(teamId, adminId);

        // Verify Perms (Owner or Admin)
        const operator = team.members.find(m => m.userId === adminId);
        if (!operator || !['OWNER', 'ADMIN'].includes(operator.role)) {
            throw new ForbiddenException('Only admins can update team policies');
        }

        return this.teamModel.findByIdAndUpdate(
            teamId,
            { $set: { policies: { ...team.policies, ...policies } } },
            { new: true }
        );
    }

    async addMemberManually(teamId: string, adminId: string, memberId: string, role: string, encryptedTeamKey: string, iv: string) {
        const team = await this.getTeam(teamId, adminId);
        const admin = team.members.find(m => m.userId === adminId);
        if (!admin || !['OWNER', 'ADMIN'].includes(admin.role)) {
            throw new ForbiddenException('Insufficient permissions');
        }

        const isAlreadyMember = team.members.some(m => m.userId === memberId);
        if (isAlreadyMember) throw new ConflictException('User is already a member');

        // Enforce Team Size Limits
        const { reached, limit } = await this.pricingService.isTeamSizeLimitReached(team.ownerId, team.members.length);
        if (reached) {
            throw new ForbiddenException(`Member limit reached. Your current plan allows up to ${limit} members.`);
        }

        await this.teamModel.updateOne(
            { _id: teamId },
            { $push: { members: { userId: memberId, role } } }
        );

        await this.storeTeamKey(teamId, adminId, memberId, { encryptedTeamKey, iv });
    }

    async acceptInvitation(teamId: string, userId: string, code: string) {
        const team = await this.teamModel.findById(teamId);
        if (!team) throw new NotFoundException('Team not found');

        const member = team.members.find(m => m.userId === userId);

        if (!member) {
            throw new NotFoundException('You are not a member of this team');
        }

        if (member.status === 'active') {
            return { message: 'Already active' };
        }

        // Verify OTP
        const purpose = `team_invite:${teamId}`;
        const otp = await this.otpModel.findOne({
            userId,
            purpose,
            used: false,
            expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        if (!otp) {
            throw new ForbiddenException('Invalid or expired invitation code');
        }

        const hashedCode = crypto.createHash('sha256').update(code).digest('hex');
        // Timing safe check
        const isValid = crypto.timingSafeEqual(Buffer.from(otp.code, 'hex'), Buffer.from(hashedCode, 'hex'));

        if (!isValid) {
            throw new ForbiddenException('Invalid invitation code');
        }

        // Mark OTP used
        otp.used = true;
        await otp.save();

        // Activate Member
        await this.teamModel.updateOne(
            { _id: teamId, 'members.userId': userId },
            { $set: { 'members.$.status': 'active' } }
        );

        return { message: 'Invitation accepted' };
    }
}
