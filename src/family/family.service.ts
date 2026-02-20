import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Family, FamilyDocument } from '../schemas/family.schema';
import { FamilyKey, FamilyKeyDocument } from '../schemas/family-keys.schema';
import { Otp, OtpDocument } from '../schemas/otp.schema';
import { SupabaseService } from '../supabase/supabase.service';
import { EmailService } from '../email/email.service';
import { PricingService } from '../pricing/pricing.service';
import * as crypto from 'crypto';

@Injectable()
export class FamilyService {
    constructor(
        @InjectModel(Family.name) private readonly familyModel: Model<FamilyDocument>,
        @InjectModel(FamilyKey.name) private readonly memberKeyModel: Model<FamilyKeyDocument>,
        @InjectModel(Otp.name) private readonly otpModel: Model<OtpDocument>,
        private readonly supabaseService: SupabaseService,
        private readonly emailService: EmailService,
        private readonly pricingService: PricingService,
    ) { }

    async createFamily(userId: string, name: string) {
        const canCreate = await this.pricingService.canCreateFamily(userId);
        if (!canCreate) {
            throw new ForbiddenException('Your current plan does not support family groups. Please upgrade.');
        }

        return this.familyModel.create({
            name,
            ownerId: userId,
            members: [{ userId, role: 'OWNER', status: 'active' }],
        });
    }

    async getMyFamilies(userId: string) {
        return this.familyModel.find({ 'members.userId': userId }).exec();
    }

    async getFamily(familyId: string, userId: string) {
        const family = await this.familyModel.findById(familyId);
        if (!family) throw new NotFoundException('Family group not found');

        // Verify Membership (IDOR Prevention)
        const isMember = family.members.some(m => m.userId === userId);
        if (!isMember) throw new ForbiddenException('Access denied. You are not a member of this family.');

        return family;
    }

    async inviteMember(familyId: string, inviterId: string, email: string) {
        const family = await this.getFamily(familyId, inviterId);

        // Verify Perms (Owner or Admin)
        const inviter = family.members.find(m => m.userId === inviterId);
        if (!inviter || !['OWNER', 'ADMIN'].includes(inviter.role)) {
            throw new ForbiddenException('Only admins can invite family members');
        }

        // Resolve User
        const user = await this.supabaseService.getUserByEmail(email);
        if (!user) {
            throw new NotFoundException('User not found. They must be registered with KeyVault first.');
        }

        // Check if already member
        const exists = family.members.some(m => m.userId === user.id);
        if (exists) throw new ConflictException('User is already in this family');

        // Enforce Family Size Limits
        const { reached, limit } = await this.pricingService.isFamilySizeLimitReached(family.ownerId, family.members.length);
        if (reached) {
            throw new ForbiddenException(`Family limit reached. Your current plan allows up to ${limit} members.`);
        }

        // Add to members (status: invited)
        await this.familyModel.updateOne(
            { _id: familyId },
            {
                $push: {
                    members: {
                        userId: user.id,
                        role: 'MEMBER',
                        status: 'invited'
                    }
                }
            }
        );

        // Generate & Send OTP
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const hashedCode = crypto.createHash('sha256').update(otpCode).digest('hex');
        const purpose = `family_invite:${familyId}`;

        await this.otpModel.updateMany({ userId: user.id, purpose, used: false }, { used: true });
        await this.otpModel.create({
            userId: user.id,
            code: hashedCode,
            purpose,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });

        await this.emailService.sendTeamInvitation(email, family.name, 'Family Admin', otpCode);

        return { message: 'Family invitation sent' };
    }

    async getFamilyKey(familyId: string, userId: string) {
        const family = await this.getFamily(familyId, userId);
        const member = family.members.find(m => m.userId === userId);

        if (!member || member.status === 'suspended') {
            throw new ForbiddenException('Access denied. Your family membership is suspended or inactive.');
        }

        const key = await this.memberKeyModel.findOne({ familyId, userId });
        if (!key) throw new NotFoundException('Family key not found');
        return key;
    }

    async storeFamilyKey(familyId: string, userId: string, data: { encryptedFamilyKey: string; iv: string }) {
        // Verify Membership before storage
        await this.getFamily(familyId, userId);

        return this.memberKeyModel.findOneAndUpdate(
            { familyId, userId },
            { $set: data },
            { upsert: true, new: true }
        );
    }

    async acceptInvitation(familyId: string, userId: string, code: string) {
        const family = await this.familyModel.findById(familyId);
        if (!family) throw new NotFoundException('Family group not found');

        const member = family.members.find(m => m.userId === userId);

        if (!member) throw new NotFoundException('You are not a member of this family');
        if (member.status === 'active') return { message: 'Already active' };

        const purpose = `family_invite:${familyId}`;
        const otp = await this.otpModel.findOne({
            userId,
            purpose,
            used: false,
            expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        if (!otp) throw new ForbiddenException('Invalid or expired invitation code');

        const hashedCode = crypto.createHash('sha256').update(code).digest('hex');
        const isValid = crypto.timingSafeEqual(Buffer.from(otp.code, 'hex'), Buffer.from(hashedCode, 'hex'));

        if (!isValid) throw new ForbiddenException('Invalid invitation code');

        otp.used = true;
        await otp.save();

        await this.familyModel.updateOne(
            { _id: familyId, 'members.userId': userId },
            { $set: { 'members.$.status': 'active' } }
        );

        return { message: 'Family invitation accepted' };
    }
}
